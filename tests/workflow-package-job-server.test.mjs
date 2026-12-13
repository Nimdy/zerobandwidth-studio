import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "workflow-package-worker-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = path.join(tmp, "project-data");
process.env.COMFY_INPUT_DIR = path.join(tmp, "comfy-input");
process.env.COMFY_OUTPUT_DIR = path.join(tmp, "comfy-output");
await fs.mkdir(process.env.ZB_TEST_PROJECT_DATA_DIR, { recursive: true });
await fs.mkdir(process.env.COMFY_INPUT_DIR, { recursive: true });
await fs.mkdir(process.env.COMFY_OUTPUT_DIR, { recursive: true });

const { cockpitDb } = await import("@/lib/server/sqlite");
const jobs = await import("@/lib/projects/gpu-job-store");
const items = await import("@/lib/projects/item-store");
const projects = await import("@/lib/projects/store");
const worker = await import("@/lib/projects/workflow-package-job-server");
const itemContract = await import("@/lib/projects/item-workflow-package-contract");
const jobContract = await import("@/lib/projects/workflow-package-job-contract");
const projectKeyframeContract = await import(
  "@/lib/projects/project-keyframe-workflow-package-contract"
);
const projectKeyframeSnapshot = await import(
  "@/lib/projects/project-keyframe-workflow-package-snapshot"
);
const projectKeyframeConditionedContract = await import(
  "@/lib/projects/project-keyframe-conditioned-workflow-package-contract"
);
const projectKeyframeConditionedAdmission = await import(
  "@/lib/projects/project-keyframe-conditioned-workflow-package-server"
);
const qwenProjectKeyframe = await import(
  "@/lib/comfy/qwen-image-edit-2511-project-keyframe"
);
const resourceAdapters = await import(
  "@/lib/projects/workflow-package-resource-adapter"
);
const { prepareWorkflowPackageGenerationReceipt } = await import(
  "@/lib/receipts/workflow-package"
);
const runtime = await import("@/lib/receipts/workflow-package-runtime");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const runInputs = await import("@/lib/projects/workflow-package-run-inputs");
const { identifyLocalArtifact } = await import(
  "@/lib/projects/local-artifact-identity"
);
const { compileWorkflowPackage } = await import(
  "@/lib/comfy/workflow-package-server"
);
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { WORKFLOW_CATALOG_MANIFEST } = await import(
  "@/lib/comfy/workflow-catalog-manifest"
);
const { ComfyPromptSubmissionAmbiguousError } = await import(
  "@/lib/comfy/client"
);
const { ComfyError } = await import("@/lib/comfy/client");
const intelligence = await import("@/lib/qa/intelligence");
const { exactPromptAuthorshipEvidence, mkProject, mkShot } = await import("./helpers.mjs");

const db = cockpitDb();
const templatesRoot = path.join(process.cwd(), "templates");
const zImageEntry = WORKFLOW_CATALOG_MANIFEST.find(
  (entry) => entry.id === itemContract.ITEM_REFERENCE_PACKAGE_ID,
);
assert.ok(zImageEntry);
const sovereignZImage = Object.freeze({
  ...zImageEntry,
  operationalStatus: "sovereign",
});
const qwenConditionedEntry = WORKFLOW_CATALOG_MANIFEST.find(
  (entry) => entry.id === "qwen-image-edit-2511-official-full",
);
assert.ok(qwenConditionedEntry);
const sovereignQwenConditioned = Object.freeze({
  ...qwenConditionedEntry,
  // Explicit here so this fixture remains self-describing: production now
  // treats the exact graph/model/guard lane as execution-sovereign, while its
  // Character Side Recipe remains candidate/unqualified for output quality.
  operationalStatus: "sovereign",
});
const catalogOptions = {
  templatesRoot,
  manifest: [sovereignZImage],
};
const conditionedCatalogOptions = {
  templatesRoot,
  manifest: [sovereignQwenConditioned],
};
const projectKeyframeConditionedEntry = WORKFLOW_CATALOG_MANIFEST.find(
  (entry) =>
    entry.id
      === qwenProjectKeyframe.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
);
assert.ok(projectKeyframeConditionedEntry);
const projectKeyframeConditionedCatalogOptions = {
  templatesRoot,
  manifest: [projectKeyframeConditionedEntry],
};
const OUTPUT = Object.freeze({
  filename: "item_00001_.png",
  subfolder: "item-library/test",
  type: "output",
});
const ARTIFACT = Object.freeze({ sha256: "d".repeat(64), byteLength: 12_345 });
const CONDITIONED_INPUT = Object.freeze({
  ref: Object.freeze({
    filename: "frozen-source.png",
    subfolder: "workflow-package-inputs",
    type: "input",
  }),
  sha256: "a".repeat(64),
  byteLength: 4_321,
});
const CONDITIONED_INPUT_EVENT_ID = "e".repeat(64);
const CONDITIONED_SOURCE_BYTES = Buffer.from(
  "workflow-package-conditioned-source-fixture\n",
  "utf8",
);
const CONDITIONED_SOURCE_IDENTITY = Object.freeze({
  sha256: createHash("sha256").update(CONDITIONED_SOURCE_BYTES).digest("hex"),
  byteLength: CONDITIONED_SOURCE_BYTES.byteLength,
});

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

async function compilePayload(payload) {
  return compileWorkflowPackage(
    {
      artifactId: payload.package.artifactId,
      expectedRevisionId: payload.package.expectedRevisionId,
      bindings: payload.bindings,
    },
    catalogOptions,
  );
}

async function createRun({ priorImage = null, initialize = true } = {}) {
  const item = await items.createItem({
    type: "prop",
    name: `Glass telephone ${Math.random()}`,
    description: "A clear glass telephone on a neutral seamless background.",
  });
  if (priorImage) await items.updateItem(item.id, { image: priorImage });
  const source = items.itemRenderSourceSnapshot(await items.getItem(item.id));
  const intent = Object.freeze({ prompt: null, seed: null, width: null, height: null });
  const payload = itemContract.createItemWorkflowPackagePayload({
    source,
    intent,
    generatedSeed: 42,
  });
  const compilation = await compilePayload(payload);
  const job = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId: item.id,
    payload,
    ...(initialize
      ? {
          initialize(created) {
            prepareWorkflowPackageGenerationReceipt({
              runId: created.id,
              evidenceEpoch: payload.evidenceEpoch,
              rawIntent: payload.intent,
              resource: payload.resource,
              compilation,
            });
          },
        }
      : {}),
  });
  return { item, payload, compilation, job };
}

async function createLocationRun(options = {}) {
  const resourceId =
    `location-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  const payload = structuredClone(
    itemContract.createItemWorkflowPackagePayload({
      source: {
        id: resourceId,
        type: "interior",
        name: "Glass atrium",
        description: "A bright glass atrium with neutral walls.",
      },
      intent: { prompt: null, seed: null, width: null, height: null },
      generatedSeed: 42,
    }),
  );
  payload.resource.type = "location";
  if (options.engine) payload.engine = options.engine;
  const compilation = await compilePayload(payload);
  const job = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "location",
    resourceId,
    payload,
    initialize(created) {
      prepareWorkflowPackageGenerationReceipt({
        runId: created.id,
        evidenceEpoch: payload.evidenceEpoch,
        rawIntent: payload.intent,
        resource: payload.resource,
        compilation,
      });
    },
  });
  return { resourceId, payload, compilation, job };
}

async function createConditionedLocationRun(options = {}) {
  const runId = randomUUID();
  const resourceId =
    `location-conditioned-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  const sourcePath = path.join(tmp, `conditioned-source-${runId}.png`);
  await fs.writeFile(sourcePath, CONDITIONED_SOURCE_BYTES);
  const preparedInput = await runInputs.stageWorkflowPackageRunInput({
    runId,
    role: "source-image",
    ordinal: 0,
    mediaKind: "image",
    sourcePath,
    extension: "png",
    expectedSource: CONDITIONED_SOURCE_IDENTITY,
  });
  const inputSelector = `${preparedInput.locator.subfolder}/${preparedInput.locator.filename}`;
  const sourceSnapshot = {
    id: resourceId,
    type: "interior",
    name: "Conditioned glass atrium",
    description: "A bright glass atrium preserved from the supplied source image.",
  };
  const payload = jobContract.parseWorkflowPackageJobPayload({
    contractVersion: options.contractVersion ?? 2,
    evidenceEpoch: "generation-receipt-v1:qwen-conditioned-worker-test",
    resource: {
      type: "location",
      id: resourceId,
      sourceSnapshot,
      sourceSha256: stableJsonSha256(sourceSnapshot),
    },
    intent: {
      prompt: "Preserve the exact atrium while changing the camera to eye level.",
      seed: 73,
    },
    recipe: {
      id: "qwen-conditioned-worker-test",
      version: "1",
    },
    package: {
      artifactId: sovereignQwenConditioned.id,
      expectedRevisionId:
        `${sovereignQwenConditioned.id}@sha256:${sovereignQwenConditioned.expectedRawSha256}`,
    },
    bindings: [
      {
        slotId: "referenceImage",
        value: inputSelector,
      },
      {
        slotId: "prompt",
        value: "Preserve the exact atrium while changing the camera to eye level.",
      },
      { slotId: "seed", value: 73 },
      { slotId: "outputPrefix", value: `location-library/${resourceId}` },
    ],
    engine: "qwen-image-edit",
    output: {
      role: "generated-image",
      mediaKind: "image",
      cardinality: "one",
    },
    ...((options.contractVersion ?? 2) === 2
      ? { modelManifest: sovereignQwenConditioned.modelManifest }
      : {}),
  });
  const compilation = await compileWorkflowPackage(
    {
      artifactId: payload.package.artifactId,
      expectedRevisionId: payload.package.expectedRevisionId,
      bindings: payload.bindings,
    },
    conditionedCatalogOptions,
  );
  const job = jobs.createWorkflowPackageJobAdmitting({
    id: runId,
    resourceType: "location",
    resourceId,
    payload,
    initialize(created) {
      const receipt = prepareWorkflowPackageGenerationReceipt({
        runId: created.id,
        evidenceEpoch: payload.evidenceEpoch,
        rawIntent: payload.intent,
        resource: payload.resource,
        compilation,
        preparedInputArtifact: {
          role: preparedInput.role,
          mediaKind: preparedInput.mediaKind,
          cardinality: "one",
          slotId: "referenceImage",
          artifact: {
            sha256: preparedInput.sha256,
            byteLength: preparedInput.byteLength,
            locator: preparedInput.locator,
          },
        },
      });
      const inputEvent = receipt.events.find(
        (event) => event.eventKey === "initial:input-artifact",
      );
      assert.ok(inputEvent);
      runInputs.registerWorkflowPackageRunInputInCurrentTransaction({
        prepared: preparedInput,
        receiptEventId: inputEvent.eventId,
      });
    },
  });
  return { resourceId, payload, compilation, job, preparedInput };
}

async function appendProject(project) {
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  let current = { projects: [], __itemsMigrated: true };
  try {
    current = JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  current.projects = current.projects.filter((candidate) => candidate.id !== project.id);
  current.projects.push(project);
  await fs.writeFile(file, JSON.stringify(current, null, 2), "utf8");
}

async function createProjectKeyframeRun(options = {}) {
  const suffix = options.suffix ?? `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  const projectId = options.projectId ?? `project-package-${suffix}`;
  const shotId = options.shotId ?? `shot-package-${suffix}`;
  const shot = mkShot({
    id: shotId,
    prompt: options.prompt ?? "The subject crosses an empty studio under hard side light.",
    includeCharacter: false,
  });
  Object.assign(shot, {
    seed: 43,
    width: 1536,
    height: 1024,
    keyframeRunId: null,
  });
  const project = mkProject([shot], {
    id: projectId,
    slug: projectId,
    keyframeEngine: "z-image",
    promptEnhance: false,
    character: null,
    location: null,
  });
  await appendProject(project);
  const source = projectKeyframeSnapshot
    .createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot);
  const payload = projectKeyframeContract.createProjectKeyframeWorkflowPackagePayload({
    source,
    promptAuthorship: exactPromptAuthorshipEvidence({
      projectId,
      shotId,
      prompt: shot.prompt,
    }),
  });
  const compilation = await compilePayload(payload);
  const job = jobs.createWorkflowPackageJobAdmitting({
    projectId,
    shotId,
    stage: "keyframe",
    resourceType: "project-keyframe",
    resourceId: shotId,
    payload,
    initialize(created) {
      prepareWorkflowPackageGenerationReceipt({
        runId: created.id,
        evidenceEpoch: payload.evidenceEpoch,
        rawIntent: payload.intent,
        resource: payload.resource,
        compilation,
      });
    },
  });
  return { project, shot, source, payload, compilation, job };
}

function projectKeyframeMedia(shot) {
  return structuredClone({
    keyframe: shot.keyframe,
    keyframeRunId: shot.keyframeRunId ?? null,
    keyframeSource: shot.keyframeSource ?? null,
    clip: shot.clip,
    clipRunId: shot.clipRunId ?? null,
    originalClip: shot.originalClip ?? null,
    originalClipRunId: shot.originalClipRunId ?? null,
    takes: shot.takes ?? [],
    output: shot.output,
    qa: shot.qa ?? null,
    enhancedClip: shot.enhancedClip ?? null,
    joinQa: shot.joinQa ?? null,
  });
}

async function createRealConditionedProjectKeyframeRun() {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  const projectId = `conditioned-project-package-${suffix}`;
  const shotId = `conditioned-shot-package-${suffix}`;
  const characterId = `conditioned-actor-${suffix}`;
  const sourceBytes = Buffer.from(
    `real conditioned project-keyframe source ${suffix}\n`,
    "utf8",
  );
  const sourceSha256 = createHash("sha256").update(sourceBytes).digest("hex");
  const sourceRef = Object.freeze({
    filename: `front-${suffix}.png`,
    subfolder: `character-library/${characterId}`,
    type: "input",
  });
  const sourceDirectory = path.join(
    process.env.COMFY_INPUT_DIR,
    sourceRef.subfolder,
  );
  await fs.mkdir(sourceDirectory, { recursive: true });
  await fs.writeFile(path.join(sourceDirectory, sourceRef.filename), sourceBytes);
  const sourceArtifact = Object.freeze({
    ref: sourceRef,
    artifactId: `sha256:${sourceSha256}`,
    artifactSha256: sourceSha256,
    byteLength: sourceBytes.byteLength,
    provenance: "source-upload",
    selectedFrom: Object.freeze({ kind: "managed-view", view: "front" }),
    selectedAt: "2026-07-14T12:00:00.000Z",
  });

  const shot = mkShot({
    id: shotId,
    prompt:
      "The exact actor stands in a clean rehearsal room under soft window light.",
    includeCharacter: true,
    status: "completed",
    stage: "done",
    keyframe: {
      filename: "prior-keyframe.png",
      subfolder: `keyframe/projects/${projectId}/prior`,
      type: "output",
    },
    clip: {
      filename: "prior-clip.mp4",
      subfolder: `video/${projectId}/prior`,
      type: "output",
    },
  });
  Object.assign(shot, {
    seed: 43,
    width: 1024,
    height: 576,
    keyframeRunId: "prior-keyframe-run",
    keyframeSource: "generated",
    clipRunId: "prior-clip-run",
    originalClip: {
      filename: "prior-original.mp4",
      subfolder: `video/${projectId}/original`,
      type: "output",
    },
    originalClipRunId: "prior-original-run",
    takes: [{
      clip: {
        filename: "prior-take.mp4",
        subfolder: `video/${projectId}/takes`,
        type: "output",
      },
      clipRunId: "prior-take-run",
      createdAt: "2026-07-14T12:01:00.000Z",
    }],
    output: {
      filename: "prior-clip.mp4",
      subfolder: `video/${projectId}/prior`,
      type: "output",
    },
    qa: {
      verdict: "pass",
      score: 0.93,
      reasons: [],
      retries: 0,
      measured: {
        sharpness: 0.9,
        contrast: 0.8,
        faceHeightRatio: 0.3,
        textAreaRatio: 0,
      },
      at: "2026-07-14T12:02:00.000Z",
    },
    enhancedClip: {
      ref: {
        filename: "prior-enhanced.mp4",
        subfolder: `video/${projectId}/enhanced`,
        type: "output",
      },
      fps: 48,
      createdAt: "2026-07-14T12:03:00.000Z",
    },
    joinQa: {
      pair: "prior-pair",
      ssim: 0.91,
      msad: 0.04,
      verdict: "continuous",
      at: "2026-07-14T12:04:00.000Z",
    },
  });
  const project = mkProject([shot], {
    id: projectId,
    slug: projectId,
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    location: null,
    character: {
      characterId,
      name: "Exact conditioned actor",
      description: "the exact frozen conditioned actor",
      image: sourceRef,
      sourceArtifact,
      promptId: null,
    },
  });
  await appendProject(project);
  const before = structuredClone(
    (await projects.getProject(projectId)).shots.find(
      (candidate) => candidate.id === shotId,
    ),
  );
  assert.ok(before);

  const projection =
    await projectKeyframeConditionedAdmission
      .admitProjectKeyframeConditionedWorkflowPackage(
        { projectId, shotId },
        { ensureWorker() {} },
      );
  assert.ok(projection.runId);
  const job = jobs.getJob(projection.runId);
  assert.ok(job);
  const payload = projectKeyframeConditionedContract
    .assertProjectKeyframeConditionedWorkflowPackagePayload(job.payload, {
      projectId,
      shotId,
      runId: job.id,
    });
  const compilation = await compileWorkflowPackage(
    {
      artifactId: payload.package.artifactId,
      expectedRevisionId: payload.package.expectedRevisionId,
      bindings: payload.bindings,
    },
    projectKeyframeConditionedCatalogOptions,
  );
  const preparedInput = runInputs.readWorkflowPackageRunInputs(job.id)[0];
  assert.ok(preparedInput);
  return {
    projectId,
    shotId,
    before,
    payload,
    compilation,
    preparedInput,
    job,
  };
}

function locationAdapter(state) {
  return {
    resourceType: "location",
    parsePayload(value) {
      const payload = jobContract.parseWorkflowPackageJobPayload(value);
      if (payload.resource.type !== "location") {
        throw new Error("Expected a location Workflow Package payload.");
      }
      return payload;
    },
    assertRunIdentity(payload, run) {
      if (
        run.projectId !== "__library__"
        || run.shotId !== null
        || run.stage !== null
        || run.resourceType !== "location"
        || run.resourceId !== payload.resource.id
      ) {
        throw new Error("Expected exact indexed location Run identity.");
      }
    },
    sourceName(payload) {
      return payload.resource.sourceSnapshot.name;
    },
    async claim({ payload, run }) {
      state.claims.push({ resourceId: payload.resource.id, runId: run.id });
      if (state.owner === null) {
        state.owner = run.id;
        return { outcome: "claimed" };
      }
      return { outcome: state.owner === run.id ? "already-owned" : "busy" };
    },
    async adopt({ run, output }) {
      state.adoptions.push({ runId: run.id, output });
      if (state.owner !== run.id) return { outcome: "stale" };
      state.owner = null;
      state.output = output;
      return { outcome: "adopted" };
    },
    async fail({ run }) {
      state.failures.push(run.id);
      if (state.owner !== run.id) {
        return { outcome: "stale", exactRunOwnerReleased: true };
      }
      state.owner = null;
      return { outcome: "failed", exactRunOwnerReleased: true };
    },
    telemetry() {
      return { kind: "workflow-package-location" };
    },
    enginePreparation(payload) {
      return { engine: payload.engine, skipFree: false };
    },
  };
}

function identity(job) {
  return {
    id: job.id,
    projectId: job.projectId,
    shotId: job.shotId,
    stage: job.stage,
    resourceType: job.resourceType,
    resourceId: job.resourceId,
  };
}

async function claimRun(run, workerName, admissionOverrides = {}) {
  await worker.reconcileWorkflowPackageAdmissions(admissionOverrides);
  const generation = jobs.bootWorkerGeneration(workerName);
  const claimed = jobs.claimNextGpuJob({
    workerName,
    owner: `${workerName}-owner-${generation}`,
    generation,
    leaseMs: 30_000,
  });
  assert.equal(claimed?.id, run.job.id);
  return {
    claimed,
    context: {
      workerName,
      owner: `${workerName}-owner-${generation}`,
      generation,
      leaseMs: 30_000,
      heartbeatMs: 60_000,
      cleanupLeaseMs: 120_000,
      observationWaitMs: 0,
    },
  };
}

function expireRun(runId) {
  db.prepare(
    "UPDATE cockpit_jobs SET lease_expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?",
  ).run(runId);
}

function terminalHistory(promptId, graph, { mismatch = false, executionError = null, executionInterrupted = false } = {}) {
  const executed = mismatch
    ? { ...graph, injected: { class_type: "SilentMutation", inputs: {} } }
    : graph;
  return {
    [promptId]: {
      prompt: [1, promptId, executed],
      outputs: executionError || executionInterrupted ? {} : { "9": { images: [OUTPUT] } },
      status: executionError || executionInterrupted
        ? {
            completed: false,
            status_str: "error",
            messages: executionInterrupted
              ? [["execution_interrupted", { prompt_id: promptId, node_id: "8", node_type: "KSampler", executed: ["1", "2"] }]]
              : [["execution_error", { exception_message: executionError }]],
          }
        : { completed: true, status_str: "success", messages: [] },
    },
  };
}

function fakeLease(log) {
  return {
    initialOwnerId: "fake-worker",
    currentOwnerId: "fake-worker",
    attachedPromptId: null,
    handoff() {},
    accept() {},
    abortUnaccepted() { return true; },
    renew() {
      log.renew += 1;
      return true;
    },
    release() { log.release += 1; },
  };
}

function modelVerificationFor(manifest, verifiedAt) {
  return {
    manifestSha256: manifest.manifestSha256,
    verifiedAt,
    artifacts: manifest.artifacts.map(
      ({ role, locator, byteLength, sha256 }) => ({
        role,
        locator,
        byteLength,
        sha256,
      }),
    ),
  };
}

function dependencies(run, options = {}) {
  const log = options.log ?? {
    queue: 0,
    prepare: 0,
    free: 0,
    renew: 0,
    release: 0,
    attempts: 0,
    finalized: [],
    modelVerifications: [],
  };
  const history = options.history ?? terminalHistory(run.job.id, run.compilation.workflow);
  return {
    log,
    overrides: {
      executionMemory: () => ({ async start() {}, noteHistory() {}, async seal() {}, dispose() {} }),
      compile: (request) => compileWorkflowPackage(request, catalogOptions),
      reserveGpu: () => ({ admitted: true, lease: fakeLease(log) }),
      inspectQueue: async () => ({ safe: true }),
      prepare: async (...args) => {
        log.prepare += 1;
        (log.prepareCalls ??= []).push(args);
        return { coldStart: false };
      },
      prepareHeavy: async () => {
        log.prepareHeavy = (log.prepareHeavy ?? 0) + 1;
        return { coldStart: true };
      },
      verifyModels: async (manifest) => {
        const verifications = (log.modelVerifications ??= []);
        const verification = modelVerificationFor(
          manifest,
          `2026-07-14T12:00:0${verifications.length}.000Z`,
        );
        verifications.push(verification);
        return verification;
      },
      free: async (engine) => {
        log.free += 1;
        (log.cleanupEngines ??= []).push(engine);
      },
      queue: options.queue ?? (async (_source, _compilation, queueOptions) => {
        await queueOptions.beforeSubmit?.();
        log.queue += 1;
        return { promptId: run.job.id, number: 1 };
      }),
      observe: options.observe ?? (async () => ({
        state: "terminal",
        status: { phase: "completed", output: null, error: null, queuePosition: -1 },
      })),
      history: options.historyReader ?? (async () => history),
      identifyArtifact: async () => ARTIFACT,
      cancel: async () => undefined,
      wait: async () => undefined,
      now: () => new Date("2026-07-13T23:59:00.000Z"),
      recordAttempt: () => { log.attempts += 1; return true; },
      finalizeAttempt: (_id, status) => { log.finalized.push(status); },
      recordExecutedWorkflow: () => undefined,
      ...(options.extra ?? {}),
    },
  };
}

function conditionedCheckpoint(run, input = CONDITIONED_INPUT) {
  return (guardInput) => {
    const checkpoint = runtime.assertWorkflowPackagePreparedCompilation(guardInput);
    return {
      ...checkpoint,
      inputs: [{
        direction: "input",
        bindingId: "input:source-image:0",
        contractVersion: 2,
        role: "source-image",
        ordinal: 0,
        mediaKind: "image",
        state: "present",
        identity: {
          artifactId: `sha256:${input.sha256}`,
          sha256: input.sha256,
          byteLength: input.byteLength,
          mediaKind: "image",
          locator: input.ref,
        },
        producer: { state: "missing", reason: "Source fixture." },
        derivedFrom: { state: "not-applicable", reason: "Source fixture." },
        latestEvent: { eventId: CONDITIONED_INPUT_EVENT_ID },
      }],
    };
  };
}

function conditionedRunInputRecord(run, input = CONDITIONED_INPUT) {
  return {
    runId: run.job.id,
    role: "source-image",
    ordinal: 0,
    mediaKind: "image",
    receiptEventId: CONDITIONED_INPUT_EVENT_ID,
    sha256: input.sha256,
    byteLength: input.byteLength,
    extension: "png",
    filename: input.ref.filename,
    subfolder: input.ref.subfolder,
    relativePath: `${input.ref.subfolder}/${input.ref.filename}`,
    locator: input.ref,
    state: "ready",
    createdAt: "2026-07-13T23:58:00.000Z",
    readyAt: "2026-07-13T23:58:00.000Z",
    retainedAt: null,
    terminalHistoryEventId: null,
    terminalHistoryAt: null,
    deletingAt: null,
    deletedAt: null,
    quarantinedAt: null,
    quarantineReason: null,
    updatedAt: "2026-07-13T23:58:00.000Z",
  };
}

function conditionedLifecycleOverrides(run, verifyRunInput) {
  const record = conditionedRunInputRecord(run);
  return {
    readRunInputs: () => [record],
    verifyRunInput,
    recordRunInputTerminalHistory: () => record,
    reconcileRunInputs: async () => ({
      examined: 0,
      verified: 0,
      deleted: 0,
      quarantined: 0,
      notEligible: 0,
      errors: [],
    }),
  };
}

async function reclaim(run, workerName) {
  expireRun(run.job.id);
  return claimRun(run, workerName);
}

test("admission replay never clears an exact Run another reconciler already activated", async () => {
  const run = await createRun();
  const summary = await worker.reconcileWorkflowPackageAdmissions({
    activate(value) {
      jobs.activateWorkflowPackageJob(value);
      return null;
    },
  });
  assert.equal(summary.activated, 1);
  assert.equal(jobs.getJob(run.job.id).status, "queued");
  assert.equal((await items.getItem(run.item.id)).promptId, run.job.id);

  await items.failItemRender(run.item.id, run.job.id, "Fixture cleanup.");
  db.prepare(
    "UPDATE cockpit_jobs SET status = 'failed', finished_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).run(run.job.id);
});

test("admission accepts an exact Run another reconciler already activated and completed", async () => {
  const run = await createLocationRun();
  const state = { owner: null, output: null, claims: [], adoptions: [], failures: [] };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);

  const summary = await worker.reconcileWorkflowPackageAdmissions({
    resourceAdapters: registry,
    activate(value) {
      assert.ok(jobs.activateWorkflowPackageJob(value));
      state.owner = null;
      state.output = OUTPUT;
      db.prepare(
        `UPDATE cockpit_jobs
         SET status = 'succeeded', finished_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'queued'`,
      ).run(value.id);
      return null;
    },
  });

  assert.equal(summary.activated, 1);
  assert.equal(summary.failed, 0);
  assert.equal(summary.held, 0);
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
  assert.equal(state.owner, null);
  assert.deepEqual(state.output, OUTPUT);
  assert.deepEqual(state.failures, []);
});

test("admission resolves a strict non-item resource adapter from the payload type", async () => {
  const run = await createLocationRun();
  const state = { owner: null, output: null, claims: [], adoptions: [], failures: [] };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);

  const summary = await worker.reconcileWorkflowPackageAdmissions({
    resourceAdapters: registry,
  });

  assert.equal(summary.activated, 1);
  assert.equal(jobs.getJob(run.job.id).status, "queued");
  assert.equal(state.owner, run.job.id);
  assert.deepEqual(state.claims, [
    { resourceId: run.resourceId, runId: run.job.id },
  ]);

  state.owner = null;
  db.prepare(
    "UPDATE cockpit_jobs SET status = 'failed', finished_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).run(run.job.id);
});

test("admission compensates invalid and source-diverged exact crash-window owners", async () => {
  const invalidItem = await items.createItem({
    type: "prop",
    name: "Invalid owner fixture",
    description: "A prior image must survive.",
  });
  const prior = { filename: "prior.png", subfolder: "item-library/prior", type: "output" };
  await items.updateItem(invalidItem.id, { image: prior });
  const invalidJob = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId: invalidItem.id,
    payload: { malformed: true },
  });
  await items.claimItemRender(
    invalidItem.id,
    invalidJob.id,
    items.itemRenderSourceSha256(items.itemRenderSourceSnapshot(await items.getItem(invalidItem.id))),
  );
  await worker.reconcileWorkflowPackageAdmissions();
  assert.equal(jobs.getJob(invalidJob.id).status, "failed");
  assert.equal((await items.getItem(invalidItem.id)).promptId, null);
  assert.deepEqual((await items.getItem(invalidItem.id)).image, prior);

  const diverged = await createRun({ priorImage: prior });
  await items.claimItemRender(
    diverged.item.id,
    diverged.job.id,
    diverged.payload.resource.sourceSha256,
  );
  await items.updateItem(diverged.item.id, { description: "Changed after the admission claim." });
  await worker.reconcileWorkflowPackageAdmissions();
  assert.equal(jobs.getJob(diverged.job.id).status, "failed");
  assert.equal((await items.getItem(diverged.item.id)).promptId, null);
  assert.deepEqual((await items.getItem(diverged.item.id)).image, prior);
});

test("malformed project-keyframe payload cleanup uses indexed project and Shot only", async () => {
  const run = await createProjectKeyframeRun({ suffix: "malformed-cleanup" });
  const foreignProjectId = "project-package-malformed-foreign";
  const foreignShot = mkShot({
    id: run.shot.id,
    prompt: run.shot.prompt,
    includeCharacter: false,
  });
  Object.assign(foreignShot, {
    seed: 43,
    width: 1536,
    height: 1024,
    keyframeRunId: null,
  });
  const foreignProject = mkProject([foreignShot], {
    id: foreignProjectId,
    slug: foreignProjectId,
    keyframeEngine: "z-image",
    promptEnhance: false,
    character: null,
    location: null,
  });
  await appendProject(foreignProject);
  const foreignSource = projectKeyframeSnapshot
    .createProjectKeyframeWorkflowPackageSourceSnapshot(foreignProject, foreignShot);

  assert.equal((await projects.claimProjectKeyframeRender(
    run.project.id,
    run.shot.id,
    run.job.id,
    run.payload.resource.sourceSha256,
  )).outcome, "claimed");
  assert.equal((await projects.claimProjectKeyframeRender(
    foreignProject.id,
    foreignShot.id,
    run.job.id,
    projectKeyframeSnapshot.projectKeyframeWorkflowPackageSourceSha256(foreignSource),
  )).outcome, "claimed");

  const summary = await worker.reconcileWorkflowPackageAdmissions({
    list: () => [{ ...run.job, payload: { malformed: true } }],
  });
  assert.equal(summary.failed, 1);
  assert.equal(jobs.getJob(run.job.id).status, "failed");

  const exact = (await projects.getProject(run.project.id)).shots[0];
  assert.equal(exact.promptId, null);
  assert.equal(exact.status, "failed");
  const foreign = (await projects.getProject(foreignProject.id)).shots[0];
  assert.equal(
    foreign.promptId,
    run.job.id,
    "malformed payload cleanup must not follow a same-id Shot into another project",
  );
  assert.equal(foreign.status, "queued");
  await projects.failProjectKeyframeRender(
    foreignProject.id,
    foreignShot.id,
    run.job.id,
    "Fixture cleanup.",
  );
});

test("malformed admission stays active when project-keyframe cleanup leaves its exact Shot owner", async () => {
  const run = await createProjectKeyframeRun({ suffix: "malformed-retained-owner" });
  assert.equal((await projects.claimProjectKeyframeRender(
    run.project.id,
    run.shot.id,
    run.job.id,
    run.payload.resource.sourceSha256,
  )).outcome, "claimed");
  await projects.updateShot(run.project.id, run.shot.id, {
    status: "rendering",
    stage: "clip",
  });

  const summary = await worker.reconcileWorkflowPackageAdmissions({
    list: () => [{ ...run.job, payload: { malformed: true } }],
  });

  assert.equal(summary.failed, 0);
  assert.equal(summary.held, 1);
  assert.equal(jobs.getJob(run.job.id).status, "admitting");
  const retained = (await projects.getProject(run.project.id)).shots[0];
  assert.equal(retained.promptId, run.job.id);
  assert.equal(retained.stage, "clip");

  await projects.updateShot(run.project.id, run.shot.id, { stage: "keyframe" });
  assert.equal((await projects.failProjectKeyframeRender(
    run.project.id,
    run.shot.id,
    run.job.id,
    "Fixture cleanup.",
  )).outcome, "failed");
  assert.ok(jobs.failWorkflowPackageJobAdmission(identity(run.job), "Fixture cleanup."));
});

test("stopped admission stays active when cleanup cannot release its exact project-keyframe owner", async () => {
  const run = await createProjectKeyframeRun({ suffix: "stop-retained-owner" });
  assert.equal((await projects.claimProjectKeyframeRender(
    run.project.id,
    run.shot.id,
    run.job.id,
    run.payload.resource.sourceSha256,
  )).outcome, "claimed");
  await projects.updateShot(run.project.id, run.shot.id, {
    status: "rendering",
    stage: "clip",
  });
  jobs.requestStopJob(run.job.id);

  const summary = await worker.reconcileWorkflowPackageAdmissions();

  assert.equal(summary.failed, 0);
  assert.equal(summary.held, 1);
  assert.equal(jobs.getJob(run.job.id).status, "admitting");
  assert.equal(jobs.getJob(run.job.id).stopRequested, true);
  assert.equal(
    (await projects.getProject(run.project.id)).shots[0].promptId,
    run.job.id,
  );

  await projects.updateShot(run.project.id, run.shot.id, { stage: "keyframe" });
  await projects.failProjectKeyframeRender(
    run.project.id,
    run.shot.id,
    run.job.id,
    "Fixture cleanup.",
  );
  assert.ok(jobs.stopWorkflowPackageJobAdmission(identity(run.job)));
});

test("diverged admission stays active when cleanup cannot release its exact project-keyframe owner", async () => {
  const run = await createProjectKeyframeRun({ suffix: "claim-retained-owner" });
  assert.equal((await projects.claimProjectKeyframeRender(
    run.project.id,
    run.shot.id,
    run.job.id,
    run.payload.resource.sourceSha256,
  )).outcome, "claimed");
  await projects.updateShot(run.project.id, run.shot.id, {
    prompt: "The source changed while its inconsistent owner remained live.",
    status: "rendering",
    stage: "clip",
  });

  const summary = await worker.reconcileWorkflowPackageAdmissions();

  assert.equal(summary.failed, 0);
  assert.equal(summary.held, 1);
  assert.equal(jobs.getJob(run.job.id).status, "admitting");
  assert.equal(
    (await projects.getProject(run.project.id)).shots[0].promptId,
    run.job.id,
  );

  await projects.updateShot(run.project.id, run.shot.id, { stage: "keyframe" });
  await projects.failProjectKeyframeRender(
    run.project.id,
    run.shot.id,
    run.job.id,
    "Fixture cleanup.",
  );
  assert.ok(jobs.failWorkflowPackageJobAdmission(identity(run.job), "Fixture cleanup."));
});

test("activation failure stays admitting when adapter proof says the exact owner remains", async () => {
  const run = await createProjectKeyframeRun({ suffix: "activation-retained-owner" });
  const retainedAdapter = {
    ...resourceAdapters.PROJECT_KEYFRAME_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    async fail() {
      return { outcome: "stale", exactRunOwnerReleased: false };
    },
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    retainedAdapter,
  ]);

  const summary = await worker.reconcileWorkflowPackageAdmissions({
    resourceAdapters: registry,
    activate: () => null,
  });

  assert.equal(summary.failed, 0);
  assert.equal(summary.held, 1);
  assert.equal(jobs.getJob(run.job.id).status, "admitting");
  assert.equal(
    (await projects.getProject(run.project.id)).shots[0].promptId,
    run.job.id,
  );

  await projects.failProjectKeyframeRender(
    run.project.id,
    run.shot.id,
    run.job.id,
    "Fixture cleanup.",
  );
  assert.ok(jobs.failWorkflowPackageJobAdmission(identity(run.job), "Fixture cleanup."));
});

test("project-keyframe admission rejects indexed row and immutable payload scope drift before claim", async () => {
  const cases = [
    {
      label: "indexed project",
      mutate(job) { return { ...job, projectId: "other-project" }; },
    },
    {
      label: "indexed Shot",
      mutate(job) { return { ...job, shotId: "other-shot" }; },
    },
    {
      label: "indexed stage",
      mutate(job) { return { ...job, stage: "clip" }; },
    },
    {
      label: "payload project",
      mutate(job) {
        const payload = structuredClone(job.payload);
        payload.resource.sourceSnapshot.projectId = "other-project";
        return { ...job, payload };
      },
    },
    {
      label: "payload Shot",
      mutate(job) {
        const payload = structuredClone(job.payload);
        payload.resource.sourceSnapshot.shotId = "other-shot";
        return { ...job, payload };
      },
    },
  ];

  for (const [index, candidate] of cases.entries()) {
    const run = await createProjectKeyframeRun({ suffix: `identity-drift-${index}` });
    const summary = await worker.reconcileWorkflowPackageAdmissions({
      list: () => [candidate.mutate(run.job)],
    });
    const shot = (await projects.getProject(run.project.id)).shots[0];
    assert.equal(shot.promptId, null, `${candidate.label} claimed the Shot`);
    assert.equal(shot.status, "draft", `${candidate.label} changed Shot lifecycle`);
    assert.notEqual(
      jobs.getJob(run.job.id).status,
      "queued",
      `${candidate.label} activated a mismatched Run`,
    );
    assert.equal(summary.activated, 0, candidate.label);
    if (jobs.getJob(run.job.id).status === "admitting") {
      db.prepare(
        "UPDATE cockpit_jobs SET status = 'failed', finished_at = CURRENT_TIMESTAMP WHERE id = ?",
      ).run(run.job.id);
    }
  }
});

test("stopping an admitting Run clears its exact crash-window item owner before terminalizing", async () => {
  const prior = { filename: "prior.png", subfolder: "item-library/prior", type: "output" };
  const run = await createRun({ priorImage: prior });
  await items.claimItemRender(
    run.item.id,
    run.job.id,
    run.payload.resource.sourceSha256,
  );

  const requested = jobs.requestStopJob(run.job.id);
  assert.equal(requested.status, "admitting");
  assert.equal(requested.stopRequested, true);
  assert.equal((await items.getItem(run.item.id)).promptId, run.job.id);

  const summary = await worker.reconcileWorkflowPackageAdmissions();
  assert.equal(summary.failed, 1);
  assert.equal(jobs.getJob(run.job.id).status, "stopped");
  const item = await items.getItem(run.item.id);
  assert.equal(item.promptId, null);
  assert.deepEqual(item.image, prior);
});

test("a stop racing exact activation cannot be erased or queue the Run", async () => {
  const prior = { filename: "prior.png", subfolder: "item-library/prior", type: "output" };
  const run = await createRun({ priorImage: prior });
  const summary = await worker.reconcileWorkflowPackageAdmissions({
    activate(identity) {
      jobs.requestStopJob(identity.id);
      return jobs.activateWorkflowPackageJob(identity);
    },
  });

  assert.equal(summary.activated, 0);
  assert.equal(summary.failed, 1);
  assert.equal(jobs.getJob(run.job.id).status, "stopped");
  const item = await items.getItem(run.item.id);
  assert.equal(item.promptId, null);
  assert.deepEqual(item.image, prior);
});

test("a transition race after proven cleanup is held for worker-side re-claim", async () => {
  const run = await createRun();
  const summary = await worker.reconcileWorkflowPackageAdmissions({
    activate: () => null,
    failAdmission(value) {
      assert.ok(jobs.activateWorkflowPackageJob(value));
      return null;
    },
  });

  assert.equal(summary.activated, 0);
  assert.equal(summary.failed, 0);
  assert.equal(summary.held, 1);
  assert.equal(jobs.getJob(run.job.id).status, "queued");
  assert.equal(
    (await items.getItem(run.item.id)).promptId,
    null,
    "cleanup won before the concurrent activation; the worker must re-claim",
  );

  db.prepare(
    "UPDATE cockpit_jobs SET status = 'failed', finished_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).run(run.job.id);
});

test("accepted-attempt telemetry replay never regresses an existing terminal row", () => {
  const promptId = "workflow-package-telemetry-replay";
  assert.equal(intelligence.recordLibraryRenderAttempt({
    kind: "workflow-package",
    promptId,
    entityId: "item-telemetry",
    prompt: "Original exact prompt.",
    workflow: { node: { class_type: "Fixture", inputs: {} } },
  }), true);
  intelligence.finalizeLibraryRenderAttempt(promptId, "succeeded", {
    artifact: { image: OUTPUT },
  });
  const before = db.prepare(
    "SELECT status, prompt_raw, finished_at FROM telemetry_render_attempts WHERE id = ?",
  ).get(promptId);
  assert.equal(before.status, "succeeded");
  assert.ok(before.finished_at);

  assert.equal(intelligence.recordLibraryRenderAttempt({
    kind: "workflow-package",
    promptId,
    entityId: "item-telemetry",
    prompt: "A replay must not overwrite this.",
    workflow: { mutated: true },
  }), true);
  const afterReplay = db.prepare(
    "SELECT status, prompt_raw, finished_at FROM telemetry_render_attempts WHERE id = ?",
  ).get(promptId);
  assert.deepEqual(afterReplay, before);
});

test("library attempt telemetry records an explicit engine without breaking the legacy z-image default", () => {
  const qwenPromptId = "workflow-package-telemetry-qwen-engine";
  assert.equal(intelligence.recordLibraryRenderAttempt({
    kind: "workflow-package",
    promptId: qwenPromptId,
    entityId: "qwen-telemetry",
    prompt: "Exact Qwen prompt.",
    engine: "qwen-image-edit",
  }), true);
  assert.equal(
    db.prepare(
      "SELECT engine FROM telemetry_render_attempts WHERE id = ?",
    ).get(qwenPromptId).engine,
    "qwen-image-edit",
  );

  const legacyPromptId = "workflow-package-telemetry-legacy-engine";
  assert.equal(intelligence.recordLibraryRenderAttempt({
    kind: "workflow-package",
    promptId: legacyPromptId,
    entityId: "legacy-telemetry",
    prompt: "Legacy Z-Image prompt.",
  }), true);
  assert.equal(
    db.prepare(
      "SELECT engine FROM telemetry_render_attempts WHERE id = ?",
    ).get(legacyPromptId).engine,
    "z-image",
  );
});

test("the happy worker accepts, receipts, hashes, adopts, frees, and terminalizes", async () => {
  const run = await createRun();
  const claim = await claimRun(run, "package-happy");
  const deps = dependencies(run);
  const outcome = await worker.runWorkflowPackageJob(
    claim.claimed,
    claim.context,
    deps.overrides,
  );
  assert.equal(outcome, "settled");
  assert.equal(deps.log.queue, 1);
  assert.equal(deps.log.attempts, 1, "telemetry starts only after acceptance");
  assert.equal(deps.log.free, 1);
  assert.equal(deps.log.release, 1);
  assert.deepEqual(deps.log.finalized, ["succeeded"]);
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
  assert.equal(jobs.getJob(run.job.id).promptId, run.job.id);
  assert.deepEqual(
    Object.keys(jobs.getJob(run.job.id).result.workflowPackageSubmission).sort(),
    [
      "candidateGraph",
      "candidateGraphSha256",
      "contractVersion",
      "modelVerification",
      "phase",
      "promptId",
    ],
  );
  assert.equal(deps.log.modelVerifications.length, 2);
  assert.deepEqual(
    jobs.getJob(run.job.id).result.workflowPackageSubmission.modelVerification,
    deps.log.modelVerifications[1],
  );
  const item = await items.getItem(run.item.id);
  assert.deepEqual(item.image, OUTPUT);
  assert.equal(item.imageRunId, run.job.id);
  const checkpoint = runtime.readWorkflowPackageRuntimeCheckpoint({
    runId: run.job.id,
    evidenceEpoch: run.payload.evidenceEpoch,
  });
  assert.equal(checkpoint.submitted.state, "present");
  assert.equal(checkpoint.executed.state, "present");
  assert.equal(checkpoint.outputs[0].state, "present");
});

test("conditioned input bytes must exist unchanged before engine preparation", async () => {
  const run = await createRun();
  const claim = await claimRun(run, "package-input-byte-preparation-guard");
  let inputChecks = 0;
  const deps = dependencies(run, {
    extra: {
      assertPrepared: conditionedCheckpoint(run),
      ...conditionedLifecycleOverrides(run, async () => {
          inputChecks += 1;
          throw new Error("Frozen source bytes are missing.");
      }),
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "settled",
  );
  assert.equal(inputChecks, 1);
  assert.equal(deps.log.prepare, 0);
  assert.equal(deps.log.queue, 0);
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.match(jobs.getJob(run.job.id).lastError, /input bytes.*missing|missing.*input bytes/i);
});

test("conditioned input bytes are re-hashed immediately before POST", async () => {
  const run = await createRun();
  const claim = await claimRun(run, "package-input-byte-submit-guard");
  let inputChecks = 0;
  const deps = dependencies(run, {
    extra: {
      assertPrepared: conditionedCheckpoint(run),
      ...conditionedLifecycleOverrides(run, async () => {
        inputChecks += 1;
        if (inputChecks === 1) return conditionedRunInputRecord(run);
        throw new Error("Frozen source bytes changed after engine preparation.");
      }),
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "settled",
  );
  assert.equal(inputChecks, 2);
  assert.equal(deps.log.prepare, 1);
  assert.equal(deps.log.queue, 0);
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.match(
    jobs.getJob(run.job.id).lastError,
    /immutable input bytes.*unavailable before submission|input bytes changed.*submission/i,
  );
});

test("unchanged conditioned input bytes are checked at both queue boundaries", async () => {
  const run = await createRun();
  const claim = await claimRun(run, "package-input-byte-happy");
  let inputChecks = 0;
  const deps = dependencies(run, {
    extra: {
      assertPrepared: conditionedCheckpoint(run),
      ...conditionedLifecycleOverrides(run, async () => {
        inputChecks += 1;
        return conditionedRunInputRecord(run);
      }),
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "settled",
  );
  assert.equal(inputChecks, 2);
  assert.equal(deps.log.queue, 1);
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
});

test("the real conditioned package receipt binds its declared source and blocks POST when current bytes change", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const checkpoint = runtime.assertWorkflowPackagePreparedCompilation({
    runId: run.job.id,
    evidenceEpoch: run.payload.evidenceEpoch,
    compilation: run.compilation,
    resource: run.payload.resource,
  });
  const referenceSlot = checkpoint.slots.find(
    (slot) => slot.name === "referenceImage",
  );
  assert.equal(
    referenceSlot?.expected,
    `${run.preparedInput.locator.subfolder}/${run.preparedInput.locator.filename}`,
  );
  assert.deepEqual(checkpoint.inputs.map((binding) => ({
    role: binding.role,
    state: binding.state,
    locator: binding.identity?.locator,
  })), [{
    role: "source-image",
    state: "present",
    locator: run.preparedInput.locator,
  }]);

  const claim = await claimRun(run, "package-real-conditioned-byte-guard", {
    resourceAdapters: registry,
  });
  let inputChecks = 0;
  const deps = dependencies(run, {
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
      async verifyRunInput(identity) {
        inputChecks += 1;
        return runInputs.verifyWorkflowPackageRunInput(identity);
      },
      async prepareHeavy() {
        deps.log.prepareHeavy = (deps.log.prepareHeavy ?? 0) + 1;
        const stagedPath = runInputs.workflowPackageRunInputAbsolutePath(run.preparedInput);
        await fs.chmod(stagedPath, 0o644);
        await fs.writeFile(stagedPath, Buffer.from("mutated-after-engine-preparation\n"));
        return { coldStart: true };
      },
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(
      claim.claimed,
      claim.context,
      deps.overrides,
    ),
    "settled",
  );
  assert.equal(inputChecks, 2, "the receipt-bound input is checked at both queue boundaries");
  assert.equal(deps.log.prepare, 0);
  assert.equal(deps.log.prepareHeavy, 1, "the Qwen guard uses heavy preparation");
  assert.equal(deps.log.queue, 0, "the simulated POST boundary is never crossed");
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.match(
    jobs.getJob(run.job.id).lastError,
    /immutable input bytes.*unavailable before submission|input bytes changed.*submission/i,
  );
  assert.deepEqual(state.adoptions, []);
  assert.deepEqual(state.failures, [run.job.id]);
  const quarantined = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  assert.equal(quarantined.state, "quarantined");
  assert.equal(quarantined.retainedAt, null);
  assert.equal(quarantined.terminalHistoryEventId, null);
});

test("model bytes must verify before heavy engine preparation", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-model-byte-preparation-guard", {
    resourceAdapters: registry,
  });
  let modelChecks = 0;
  const deps = dependencies(run, {
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
      async verifyModels() {
        modelChecks += 1;
        throw new Error("Pinned model bytes are missing.");
      },
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "settled",
  );
  assert.equal(modelChecks, 1);
  assert.equal(deps.log.prepareHeavy ?? 0, 0);
  assert.equal(deps.log.queue, 0);
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.match(jobs.getJob(run.job.id).lastError, /model bytes.*missing|missing.*model bytes/i);
});

test("a legacy v1 Run cannot execute a compilation that owns a model manifest", async () => {
  const run = await createConditionedLocationRun({ contractVersion: 1 });
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-legacy-model-manifest", {
    resourceAdapters: registry,
  });
  const deps = dependencies(run, {
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
      verifyModels: async () =>
        assert.fail("legacy/model-manifest disagreement must fail before model reads"),
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "settled",
  );
  assert.equal(deps.log.prepareHeavy ?? 0, 0);
  assert.equal(deps.log.queue, 0);
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.match(
    jobs.getJob(run.job.id).lastError,
    /version 1.*model manifest|legacy.*model manifest/i,
  );
});

test("model bytes are freshly verified immediately before the durable POST cursor", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-model-byte-submission-guard", {
    resourceAdapters: registry,
  });
  let modelChecks = 0;
  const deps = dependencies(run, {
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
      async verifyModels(manifest) {
        modelChecks += 1;
        if (modelChecks === 1) {
          return modelVerificationFor(manifest, "2026-07-14T12:30:00.000Z");
        }
        throw new Error("Pinned model bytes changed after engine preparation.");
      },
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "settled",
  );
  assert.equal(modelChecks, 2);
  assert.equal(deps.log.prepareHeavy, 1);
  assert.equal(deps.log.queue, 0);
  const failed = jobs.getJob(run.job.id);
  assert.equal(failed.status, "failed");
  assert.equal(failed.result.workflowPackageSubmission, undefined);
  assert.match(
    failed.lastError,
    /model bytes.*changed|changed.*model bytes|verification.*submission/i,
  );
});

test("the exact second model verification snapshot survives submitting, acceptance, and receipt publication", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-model-verification-cursor", {
    resourceAdapters: registry,
  });
  let submittingVerification = null;
  const deps = dependencies(run, {
    queue: async (_source, _compilation, queueOptions) => {
      await queueOptions.beforeSubmit?.();
      submittingVerification = jobs.getJob(run.job.id)
        .result.workflowPackageSubmission.modelVerification;
      return { promptId: run.job.id, number: 1 };
    },
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "settled",
  );
  assert.equal(deps.log.modelVerifications.length, 2);
  assert.notDeepEqual(deps.log.modelVerifications[0], deps.log.modelVerifications[1]);
  assert.deepEqual(submittingVerification, deps.log.modelVerifications[1]);
  assert.deepEqual(
    jobs.getJob(run.job.id).result.workflowPackageSubmission.modelVerification,
    deps.log.modelVerifications[1],
  );
  const checkpoint = runtime.readWorkflowPackageRuntimeCheckpoint({
    runId: run.job.id,
    evidenceEpoch: run.payload.evidenceEpoch,
  });
  assert.deepEqual(
    checkpoint.submitted.modelVerification,
    deps.log.modelVerifications[1],
  );
});

test("accepted-cursor recovery reuses its model verification without re-reading models or re-POSTing", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const firstClaim = await claimRun(run, "package-model-verification-crash", {
    resourceAdapters: registry,
  });
  const first = dependencies(run, {
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
      recordSubmitted() {
        throw new Error("crash after accepted cursor before receipt publication");
      },
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(
      firstClaim.claimed,
      firstClaim.context,
      first.overrides,
    ),
    "held",
  );
  assert.equal(first.log.modelVerifications.length, 2);
  const cursorVerification = structuredClone(
    jobs.getJob(run.job.id).result.workflowPackageSubmission.modelVerification,
  );
  assert.deepEqual(cursorVerification, first.log.modelVerifications[1]);
  assert.equal(
    runtime.readWorkflowPackageRuntimeCheckpoint({
      runId: run.job.id,
      evidenceEpoch: run.payload.evidenceEpoch,
    }).submitted.state,
    "pending",
  );

  expireRun(run.job.id);
  const replayClaim = await claimRun(run, "package-model-verification-replay", {
    resourceAdapters: registry,
  });
  const replay = dependencies(run, {
    queue: async () => assert.fail("accepted cursor recovery must not POST"),
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
      verifyModels: async () =>
        assert.fail("accepted cursor recovery must not recalculate model verification"),
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(
      replayClaim.claimed,
      replayClaim.context,
      replay.overrides,
    ),
    "settled",
  );
  assert.deepEqual(
    runtime.readWorkflowPackageRuntimeCheckpoint({
      runId: run.job.id,
      evidenceEpoch: run.payload.evidenceEpoch,
    }).submitted.modelVerification,
    cursorVerification,
  );
});

test("the atomic submission transition rejects graph-hash drift before retaining conditioned bytes", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-conditioned-submission-hash", {
    resourceAdapters: registry,
  });
  const exactSubmission = {
    contractVersion: 1,
    phase: "submitting",
    promptId: run.job.id,
    candidateGraphSha256: run.compilation.receipt.submittedGraphSha256,
    candidateGraph: run.compilation.workflow,
    modelVerification: modelVerificationFor(
      run.compilation.modelManifest,
      "2026-07-14T13:00:00.000Z",
    ),
  };
  assert.equal(
    jobs.beginWorkflowPackageSubmissionStrict(
      run.job.id,
      exactSubmission,
      {},
      { ...claim.context, generation: claim.context.generation + 1 },
    ),
    null,
  );
  assert.equal(runInputs.readWorkflowPackageRunInputs(run.job.id)[0].state, "ready");
  const { modelVerification: _omittedVerification, ...missingVerification } =
    exactSubmission;
  assert.throws(
    () => jobs.beginWorkflowPackageSubmissionStrict(
      run.job.id,
      missingVerification,
      {},
      claim.context,
    ),
    /model verification|model manifest|submission cursor/i,
  );
  assert.throws(
    () => jobs.beginWorkflowPackageSubmissionStrict(
      run.job.id,
      {
        ...exactSubmission,
        modelVerification: {
          ...exactSubmission.modelVerification,
          artifacts: [{
            ...exactSubmission.modelVerification.artifacts[0],
            sha256: "f".repeat(64),
          }],
        },
      },
      {},
      claim.context,
    ),
    /model verification|model manifest|submission cursor/i,
  );
  assert.equal(runInputs.readWorkflowPackageRunInputs(run.job.id)[0].state, "ready");
  assert.throws(
    () => jobs.beginWorkflowPackageSubmissionStrict(
      run.job.id,
      {
        ...exactSubmission,
        candidateGraphSha256: "0".repeat(64),
      },
      {},
      claim.context,
    ),
    /submission cursor is malformed/i,
  );
  const selfConsistentWrongGraph = {
    ...run.compilation.workflow,
    "worker-test-drift": { class_type: "Drift", inputs: {} },
  };
  assert.equal(
    jobs.beginWorkflowPackageSubmissionStrict(
      run.job.id,
      {
        ...exactSubmission,
        candidateGraph: selfConsistentWrongGraph,
        candidateGraphSha256: stableJsonSha256(selfConsistentWrongGraph),
      },
      {},
      claim.context,
    ),
    null,
    "a self-consistent graph/hash pair still cannot differ from the prepared receipt",
  );
  assert.equal(jobs.getJob(run.job.id).promptId, null);
  assert.equal(jobs.getJob(run.job.id).result.workflowPackageSubmission, undefined);
  assert.equal(runInputs.readWorkflowPackageRunInputs(run.job.id)[0].state, "ready");

  jobs.updateJob(run.job.id, {
    status: "failed",
    lastError: "Fixture teardown after graph-hash rejection.",
    leaseOwner: null,
    leaseExpiresAt: null,
    workerGeneration: null,
    finishedAt: new Date().toISOString(),
  });
  await runInputs.reconcileWorkflowPackageRunInputs({ runId: run.job.id });
  assert.equal(runInputs.readWorkflowPackageRunInputs(run.job.id)[0].state, "deleted");
});

test("a real conditioned Run retains its immutable input with submitting and cleans only after present terminal history", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-real-conditioned-lifecycle", {
    resourceAdapters: registry,
  });
  let retainedAtSubmit = null;
  const deps = dependencies(run, {
    queue: async (_source, _compilation, queueOptions) => {
      await queueOptions.beforeSubmit?.();
      retainedAtSubmit = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
      const crossed = jobs.getJob(run.job.id);
      assert.equal(retainedAtSubmit.state, "retained");
      assert.equal(crossed.promptId, run.job.id);
      assert.equal(crossed.result.workflowPackageSubmission.phase, "submitting");
      return { promptId: run.job.id, number: 1 };
    },
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "settled",
  );
  assert.ok(retainedAtSubmit);
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
  const cleaned = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  assert.equal(cleaned.state, "deleted");
  assert.match(cleaned.terminalHistoryEventId, /^[a-f0-9]{64}$/);
  await assert.rejects(
    fs.stat(runInputs.workflowPackageRunInputAbsolutePath(run.preparedInput)),
    /ENOENT/,
  );
});

test("a definite conditioned submission rejection cleans retained bytes without inventing terminal history", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-conditioned-definite-rejection", {
    resourceAdapters: registry,
  });
  const deps = dependencies(run, {
    queue: async (_source, _compilation, queueOptions) => {
      await queueOptions.beforeSubmit?.();
      throw new ComfyError("Conditioned submission rejected.", 400);
    },
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "settled",
  );
  const terminal = jobs.getJob(run.job.id);
  const cleaned = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  assert.equal(terminal.status, "failed");
  assert.equal(terminal.result.workflowPackageTerminalIntent.kind, "submission-rejected");
  assert.equal(cleaned.state, "deleted");
  assert.equal(cleaned.terminalHistoryEventId, null);
});

test("a conditioned terminal graph mismatch cleans only after binding its canonical failed receipt", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-conditioned-terminal-mismatch", {
    resourceAdapters: registry,
  });
  const deps = dependencies(run, {
    history: terminalHistory(run.job.id, run.compilation.workflow, { mismatch: true }),
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "settled",
  );
  const terminal = jobs.getJob(run.job.id);
  const cleaned = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  const receipt = db.prepare(
    `SELECT state, payload_json FROM generation_receipt_events
     WHERE event_id = ?`,
  ).get(cleaned.terminalHistoryEventId);
  assert.equal(terminal.status, "failed");
  assert.equal(cleaned.state, "deleted");
  assert.equal(receipt.state, "failed");
  assert.equal(JSON.parse(receipt.payload_json).failureKind, "executed-mismatch");
});

test("failed terminal receipt recovery attaches retained conditioned input without re-POSTing", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const firstClaim = await claimRun(run, "package-conditioned-failed-receipt-crash", {
    resourceAdapters: registry,
  });
  const first = dependencies(run, {
    history: terminalHistory(run.job.id, run.compilation.workflow, { mismatch: true }),
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
      recordRunInputTerminalHistory() {
        throw new Error("crash after failed executed-graph receipt");
      },
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(
      firstClaim.claimed,
      firstClaim.context,
      first.overrides,
    ),
    "held",
  );
  assert.equal(runInputs.readWorkflowPackageRunInputs(run.job.id)[0].state, "retained");
  assert.equal(
    runInputs.readWorkflowPackageRunInputs(run.job.id)[0].terminalHistoryEventId,
    null,
  );

  expireRun(run.job.id);
  const replayClaim = await claimRun(run, "package-conditioned-failed-receipt-replay", {
    resourceAdapters: registry,
  });
  const replay = dependencies(run, {
    queue: async () => assert.fail("failed receipt recovery must not submit"),
    historyReader: async () => assert.fail("failed receipt recovery must not reread Comfy history"),
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(
      replayClaim.claimed,
      replayClaim.context,
      replay.overrides,
    ),
    "settled",
  );
  const cleaned = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.equal(cleaned.state, "deleted");
  assert.match(cleaned.terminalHistoryEventId, /^[a-f0-9]{64}$/);
});

test("terminal recovery fails safely without adopting output when a retained input was quarantined", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const firstClaim = await claimRun(run, "package-conditioned-quarantine-crash", {
    resourceAdapters: registry,
  });
  const first = dependencies(run, {
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
      recordRunInputTerminalHistory() {
        throw new Error("crash after successful executed-graph receipt");
      },
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(
      firstClaim.claimed,
      firstClaim.context,
      first.overrides,
    ),
    "held",
  );
  const retained = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  assert.equal(retained.state, "retained");
  assert.equal(retained.terminalHistoryEventId, null);

  const inputPath = runInputs.workflowPackageRunInputAbsolutePath(run.preparedInput);
  await fs.chmod(inputPath, 0o644);
  await fs.writeFile(inputPath, "tampered after ComfyUI submission");
  await assert.rejects(
    runInputs.verifyWorkflowPackageRunInput(run.preparedInput),
    /quarantined|identity differs/i,
  );
  const quarantined = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  assert.equal(quarantined.state, "quarantined");
  assert.equal(quarantined.retainedAt, retained.retainedAt);

  expireRun(run.job.id);
  const replayClaim = await claimRun(run, "package-conditioned-quarantine-replay", {
    resourceAdapters: registry,
  });
  const replay = dependencies(run, {
    queue: async () => assert.fail("terminal quarantine recovery must not submit"),
    historyReader: async () => assert.fail("terminal quarantine recovery must not reread Comfy history"),
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(
      replayClaim.claimed,
      replayClaim.context,
      replay.overrides,
    ),
    "settled",
  );

  const terminal = jobs.getJob(run.job.id);
  const preserved = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  assert.equal(terminal.status, "failed");
  assert.match(terminal.lastError, /quarantined.*conditioning integrity/i);
  assert.equal(terminal.result.workflowPackageOutput, undefined);
  assert.deepEqual(state.adoptions, []);
  assert.deepEqual(state.failures, [run.job.id]);
  assert.equal(replay.log.free, 1);
  assert.equal(replay.log.release, 1);
  assert.equal(preserved.state, "quarantined");
  assert.equal(preserved.quarantinedAt, quarantined.quarantinedAt);
  assert.equal(preserved.quarantineReason, quarantined.quarantineReason);
  assert.match(preserved.terminalHistoryEventId, /^[a-f0-9]{64}$/);
  assert.equal(await fs.readFile(inputPath, "utf8"), "tampered after ComfyUI submission");
});

test("quarantine after an output receipt preserves evidence but blocks recovery adoption", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const firstClaim = await claimRun(run, "package-conditioned-output-quarantine-crash", {
    resourceAdapters: registry,
  });
  const first = dependencies(run, {
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
      afterOutputReceipt() {
        throw new Error("crash after conditioned output receipt");
      },
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(
      firstClaim.claimed,
      firstClaim.context,
      first.overrides,
    ),
    "held",
  );
  const held = jobs.getJob(run.job.id);
  const retained = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  assert.equal(retained.state, "retained");
  assert.match(retained.terminalHistoryEventId, /^[a-f0-9]{64}$/);
  assert.deepEqual(state.adoptions, []);
  assert.deepEqual(held.result.workflowPackageOutput, {
    contractVersion: 1,
    role: "generated-image",
    mediaKind: "image",
    cardinality: "one",
    ref: OUTPUT,
    sha256: ARTIFACT.sha256,
    byteLength: ARTIFACT.byteLength,
  });

  const inputPath = runInputs.workflowPackageRunInputAbsolutePath(run.preparedInput);
  await fs.chmod(inputPath, 0o644);
  await fs.writeFile(inputPath, "tampered after output receipt");
  await assert.rejects(
    runInputs.verifyWorkflowPackageRunInput(run.preparedInput),
    /quarantined|identity differs/i,
  );

  expireRun(run.job.id);
  const replayClaim = await claimRun(run, "package-conditioned-output-quarantine-replay", {
    resourceAdapters: registry,
  });
  const replay = dependencies(run, {
    queue: async () => assert.fail("output-receipt quarantine recovery must not submit"),
    historyReader: async () => assert.fail("output-receipt quarantine recovery must not reread history"),
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(
      replayClaim.claimed,
      replayClaim.context,
      replay.overrides,
    ),
    "settled",
  );

  const terminal = jobs.getJob(run.job.id);
  const preserved = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  assert.equal(terminal.status, "failed");
  assert.match(terminal.lastError, /quarantined.*conditioning integrity/i);
  assert.deepEqual(terminal.result.workflowPackageOutput, held.result.workflowPackageOutput);
  assert.deepEqual(state.adoptions, []);
  assert.equal(state.output, null);
  assert.deepEqual(state.failures, [run.job.id]);
  assert.equal(replay.log.free, 1);
  assert.equal(replay.log.release, 1);
  assert.equal(preserved.state, "quarantined");
  assert.equal(preserved.terminalHistoryEventId, retained.terminalHistoryEventId);
  assert.equal(await fs.readFile(inputPath, "utf8"), "tampered after output receipt");
});

test("an ambiguous conditioned submission holds retained bytes for exact recovery", async () => {
  const run = await createConditionedLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-conditioned-ambiguous-hold", {
    resourceAdapters: registry,
  });
  const deps = dependencies(run, {
    queue: async (_source, _compilation, queueOptions) => {
      await queueOptions.beforeSubmit?.();
      throw new ComfyPromptSubmissionAmbiguousError(
        "Conditioned submission response was lost.",
        run.job.id,
      );
    },
    observe: async () => ({
      state: "absent",
      status: { phase: "idle", output: null, error: null, queuePosition: -1 },
    }),
    extra: {
      resourceAdapters: registry,
      compile: (request) =>
        compileWorkflowPackage(request, conditionedCatalogOptions),
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "held",
  );
  const held = jobs.getJob(run.job.id);
  const retained = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  assert.equal(held.status, "running");
  assert.equal(held.result.workflowPackageSubmission.phase, "ambiguous");
  assert.equal(retained.state, "retained");
  assert.equal(retained.terminalHistoryEventId, null);
  await fs.stat(runInputs.workflowPackageRunInputAbsolutePath(run.preparedInput));
  jobs.updateJob(run.job.id, {
    status: "failed",
    lastError: "Fixture teardown after proving ambiguity hold.",
    leaseOwner: null,
    leaseExpiresAt: null,
    workerGeneration: null,
    finishedAt: new Date().toISOString(),
  });
});

test("the worker executes and adopts through the same strict non-item adapter", async () => {
  const run = await createLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
    telemetry: null,
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-location", {
    resourceAdapters: registry,
  });
  const deps = dependencies(run, {
    extra: {
      resourceAdapters: registry,
      recordAttempt(input) {
        state.telemetry = input;
        return true;
      },
    },
  });

  const outcome = await worker.runWorkflowPackageJob(
    claim.claimed,
    claim.context,
    deps.overrides,
  );

  assert.equal(outcome, "settled");
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
  assert.deepEqual(state.output, OUTPUT);
  assert.equal(state.adoptions.length, 1);
  assert.equal(state.telemetry.kind, "workflow-package-location");
  assert.equal(state.telemetry.entityId, run.resourceId);
  assert.equal(state.telemetry.entityName, "Glass atrium");
});

test("the default project-keyframe adapter claims, reports, and adopts the exact indexed Shot", async () => {
  const run = await createProjectKeyframeRun({ suffix: "worker-happy" });
  const claim = await claimRun(run, "package-project-keyframe");
  let telemetry = null;
  const deps = dependencies(run, {
    extra: {
      recordAttempt(input) {
        telemetry = input;
        return true;
      },
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(
      claim.claimed,
      claim.context,
      deps.overrides,
    ),
    "settled",
  );
  const shot = (await projects.getProject(run.project.id)).shots[0];
  assert.deepEqual(shot.keyframe, OUTPUT);
  assert.equal(shot.keyframeRunId, run.job.id);
  assert.equal(shot.promptId, null);
  assert.equal(shot.status, "completed");
  assert.equal(shot.stage, "keyframe_ready");
  assert.equal(telemetry.kind, "workflow-package-project-keyframe");
  assert.equal(telemetry.projectId, run.project.id);
  assert.equal(telemetry.entityId, run.shot.id);
  assert.equal(telemetry.entityName, run.shot.id);
  /* A project keyframe is a still: named to the guardian so the planner brain is released before it loads (D6). */
  assert.deepEqual(
    deps.log.prepareCalls[0][3].render,
    { workload: "still", runId: run.job.id, projectId: run.project.id, shotId: run.shot.id, packageId: run.payload.package.artifactId },
  );
});

test("the real conditioned project-keyframe Recipe receipts node 15 and crash-replays a verified ADOPTION through the default adapter", async () => {
  const run = await createRealConditionedProjectKeyframeRun();
  assert.equal(
    run.payload.recipe.id,
    projectKeyframeConditionedContract.PROJECT_KEYFRAME_CONDITIONED_RECIPE_ID,
  );
  assert.equal(
    `${run.payload.recipe.id}@${run.payload.recipe.version}`,
    "project-keyframe-character-qwen@1",
  );
  assert.equal(
    run.payload.package.artifactId,
    qwenProjectKeyframe.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  assert.equal(
    run.payload.package.expectedRevisionId,
    qwenProjectKeyframe.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  );
  assert.equal(projectKeyframeConditionedEntry.operationalStatus, "sovereign");
  assert.deepEqual(
    run.payload.modelManifest,
    qwenProjectKeyframe.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
  );
  assert.deepEqual(
    run.compilation.modelManifest,
    qwenProjectKeyframe.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
  );
  assert.equal(
    resourceAdapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve(
      "project-keyframe",
    ),
    resourceAdapters.PROJECT_KEYFRAME_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
  );

  const preparedCheckpoint = runtime.readWorkflowPackageRuntimeCheckpoint({
    runId: run.job.id,
    evidenceEpoch: run.payload.evidenceEpoch,
  });
  assert.equal(preparedCheckpoint.inputs.length, 1);
  assert.equal(preparedCheckpoint.inputs[0].bindingId, "input:source-image:0");
  assert.equal(preparedCheckpoint.inputs[0].role, "source-image");
  assert.equal(preparedCheckpoint.inputs[0].ordinal, 0);
  assert.equal(preparedCheckpoint.inputs[0].identity.sha256, run.preparedInput.sha256);
  assert.equal(run.preparedInput.role, "source-image");
  assert.equal(run.preparedInput.ordinal, 0);
  assert.equal(
    run.compilation.workflow["1"].inputs.image,
    `${run.preparedInput.locator.subfolder}/${run.preparedInput.locator.filename}`,
  );
  const outputPrefix = run.payload.bindings.find(
    (binding) => binding.slotId === "outputPrefix",
  )?.value;
  assert.equal(typeof outputPrefix, "string");
  assert.equal(run.compilation.workflow["15"].class_type, "SaveImage");
  assert.equal(run.compilation.workflow["15"].inputs.filename_prefix, outputPrefix);

  const outputSlash = outputPrefix.lastIndexOf("/");
  const output = Object.freeze({
    filename: `${outputPrefix.slice(outputSlash + 1)}_00001_.png`,
    subfolder: outputPrefix.slice(0, outputSlash),
    type: "output",
  });
  const outputBytes = Buffer.from(
    `real conditioned project-keyframe output ${run.job.id}\n`,
    "utf8",
  );
  await fs.mkdir(
    path.join(process.env.COMFY_OUTPUT_DIR, output.subfolder),
    { recursive: true },
  );
  await fs.writeFile(
    path.join(process.env.COMFY_OUTPUT_DIR, output.subfolder, output.filename),
    outputBytes,
  );
  const outputIdentity = {
    sha256: createHash("sha256").update(outputBytes).digest("hex"),
    byteLength: outputBytes.byteLength,
  };
  const history = {
    [run.job.id]: {
      prompt: [1, run.job.id, run.compilation.workflow],
      outputs: {
        "15": { images: [output] },
      },
      status: { completed: true, status_str: "success", messages: [] },
    },
  };

  const firstClaim = await claimRun(
    run,
    "package-real-conditioned-project-keyframe-output-crash",
  );
  const first = dependencies(run, {
    history,
    extra: {
      compile: (request) =>
        compileWorkflowPackage(
          request,
          projectKeyframeConditionedCatalogOptions,
        ),
      identifyArtifact: identifyLocalArtifact,
      afterOutputReceipt() {
        throw new Error("crash after real conditioned project-keyframe output receipt");
      },
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(
      firstClaim.claimed,
      firstClaim.context,
      first.overrides,
    ),
    "held",
  );
  const held = jobs.getJob(run.job.id);
  assert.equal(held.status, "running");
  assert.deepEqual(held.result.workflowPackageOutput, {
    contractVersion: 1,
    role: "generated-image",
    mediaKind: "image",
    cardinality: "one",
    ref: output,
    ...outputIdentity,
  });
  const heldShot = (await projects.getProject(run.projectId)).shots.find(
    (candidate) => candidate.id === run.shotId,
  );
  assert.deepEqual(projectKeyframeMedia(heldShot), projectKeyframeMedia(run.before));
  assert.equal(heldShot.promptId, run.job.id);
  assert.equal(heldShot.stage, "keyframe");

  expireRun(run.job.id);
  const replayClaim = await claimRun(
    run,
    "package-real-conditioned-project-keyframe-output-replay",
  );
  const replay = dependencies(run, {
    queue: async () => assert.fail("output-receipt recovery must not POST"),
    observe: async () => assert.fail("output-receipt recovery must not poll ComfyUI"),
    historyReader: async () =>
      assert.fail("output-receipt recovery must not reread ComfyUI history"),
    extra: {
      compile: (request) =>
        compileWorkflowPackage(
          request,
          projectKeyframeConditionedCatalogOptions,
        ),
      identifyArtifact: identifyLocalArtifact,
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(
      replayClaim.claimed,
      replayClaim.context,
      replay.overrides,
    ),
    "settled",
  );
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
  const settledShot = (await projects.getProject(run.projectId)).shots.find(
    (candidate) => candidate.id === run.shotId,
  );
  /*
   * UPDATED 2026-08-25. This asserted the shot was left EXACTLY as it was --
   * "Candidate settlement must not replace or invalidate any existing Shot
   * media" -- because the conditioned run used to settle as evidence only and a
   * human ceremony was the sole way to get a keyframe out of it.
   *
   * The run now adopts after verifying its output against the receipt, so the
   * assertion inverts: the keyframe becomes this run's, and every downstream
   * artifact is invalidated in the same atomic write. That invalidation is not
   * collateral -- it is why direct adoption is safe. A clip rendered from the
   * PREVIOUS keyframe must never survive alongside a new one and go on claiming
   * to descend from it (`store.ts`, the adoption patch).
   */
  /* 2026-12-01 (owner: "preserve previous takes"): the clip the new keyframe clears is kept as a past take after the one
     already there, never as the shot's clip; restore-take refuses it while this keyframe is held (EARLIER_STILL_CLIP_REFUSAL). */
  const { takes: keptTakes, ...settledMedia } = projectKeyframeMedia(settledShot);
  assert.deepEqual(settledMedia, {
    keyframe: output,
    keyframeRunId: run.job.id,
    keyframeSource: "generated",
    clip: null,
    clipRunId: null,
    originalClip: null,
    originalClipRunId: null,
    output: null,
    qa: null,
    enhancedClip: null,
    joinQa: null,
  });
  assert.deepEqual(keptTakes.map((take) => [take.clip.filename, take.clipRunId]), [["prior-take.mp4", "prior-take-run"], ["prior-clip.mp4", "prior-clip-run"]]);
  assert.notDeepEqual(
    projectKeyframeMedia(settledShot),
    projectKeyframeMedia(run.before),
    "the whole point of the change: the run must actually deliver a keyframe",
  );
  assert.equal(settledShot.promptId, null, "the claim must be released");
  assert.equal(settledShot.status, "completed");
  assert.equal(settledShot.stage, "keyframe_ready");
  assert.equal(settledShot.error, null);

  const checkpoint = runtime.readWorkflowPackageRuntimeCheckpoint({
    runId: run.job.id,
    evidenceEpoch: run.payload.evidenceEpoch,
  });
  assert.equal(checkpoint.submitted.state, "present");
  assert.equal(checkpoint.submitted.promptId, run.job.id);
  assert.equal(
    checkpoint.submitted.graphSha256,
    run.compilation.receipt.submittedGraphSha256,
  );
  assert.deepEqual(checkpoint.submitted.graph, run.compilation.workflow);
  assert.equal(
    checkpoint.submitted.modelVerification.manifestSha256,
    run.payload.modelManifest.manifestSha256,
  );
  assert.deepEqual(
    checkpoint.submitted.modelVerification.artifacts,
    run.payload.modelManifest.artifacts.map(
      ({ role, locator, byteLength, sha256 }) => ({
        role,
        locator,
        byteLength,
        sha256,
      }),
    ),
  );
  assert.equal(checkpoint.executed.state, "present");
  assert.equal(checkpoint.executed.promptId, run.job.id);
  assert.equal(
    checkpoint.executed.graphSha256,
    checkpoint.submitted.graphSha256,
  );
  assert.deepEqual(checkpoint.executed.graph, run.compilation.workflow);
  assert.equal(checkpoint.inputs.length, 1);
  assert.equal(checkpoint.inputs[0].bindingId, "input:source-image:0");
  assert.equal(checkpoint.inputs[0].identity.sha256, run.preparedInput.sha256);
  assert.equal(checkpoint.outputs.length, 1);
  assert.equal(checkpoint.outputs[0].bindingId, "output:generated-image:0");
  assert.deepEqual(checkpoint.outputs[0].identity.locator, output);
  assert.equal(checkpoint.outputs[0].identity.sha256, outputIdentity.sha256);
  assert.equal(
    checkpoint.outputs[0].identity.byteLength,
    outputIdentity.byteLength,
  );

  const receipt = readGenerationReceipt(run.job.id);
  assert.equal(receipt.status, "available");
  const submitted = receipt.links["submitted-graph"].latestEvent;
  const executed = receipt.links["executed-graph"].latestEvent;
  const input = receipt.artifacts.inputs[0];
  const receivedOutput = receipt.artifacts.outputs[0];
  assert.equal(submitted.eventKey, "submitted-graph:accepted");
  assert.equal(submitted.state, "present");
  assert.equal(executed.eventKey, "executed-graph:terminal");
  assert.equal(executed.state, "present");
  assert.equal(input.latestEvent.eventId, run.preparedInput.receiptEventId);
  assert.equal(input.bindingId, "input:source-image:0");
  assert.equal(receivedOutput.bindingId, "output:generated-image:0");
  assert.deepEqual(receivedOutput.derivedFrom, {
    state: "present",
    artifacts: [{
      runId: run.job.id,
      bindingId: "input:source-image:0",
      artifactId: `sha256:${run.preparedInput.sha256}`,
    }],
  });
  assert.ok(input.latestEvent.sequence < submitted.sequence);
  assert.ok(submitted.sequence < executed.sequence);
  assert.ok(executed.sequence < receivedOutput.latestEvent.sequence);
  const cleanedInput = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  assert.equal(cleanedInput.state, "deleted");
  assert.equal(cleanedInput.terminalHistoryEventId, executed.eventId);
});

test("a resource adapter cannot switch the immutable engine during preparation", async () => {
  const run = await createLocationRun();
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    {
      ...locationAdapter(state),
      enginePreparation() {
        return { engine: "wan", skipFree: false };
      },
    },
  ]);
  const claim = await claimRun(run, "package-location-engine-guard", {
    resourceAdapters: registry,
  });
  const deps = dependencies(run, {
    extra: { resourceAdapters: registry },
  });

  const outcome = await worker.runWorkflowPackageJob(
    claim.claimed,
    claim.context,
    deps.overrides,
  );

  assert.equal(outcome, "settled");
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.match(
    jobs.getJob(run.job.id).lastError,
    /invalid engine preparation policy/i,
  );
  assert.equal(deps.log.prepare, 0);
  assert.equal(deps.log.queue, 0);
  assert.equal(state.adoptions.length, 0);
  assert.deepEqual(state.failures, [run.job.id]);
});

test("a lane that declares a forced unload and a memory floor has both passed to the guardian, and a malformed floor fails before preparation", async () => {
  const run = await createLocationRun({ engine: "ltx" });
  const state = { owner: null, output: null, claims: [], adoptions: [], failures: [] };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    { ...locationAdapter(state), enginePreparation: (payload) => ({ engine: payload.engine, skipFree: false, forceUnload: true, minFreeBytes: 32 * 1024 ** 3 }) },
  ]);
  const claim = await claimRun(run, "package-ltx-bf16-prepare", { resourceAdapters: registry });
  const deps = dependencies(run, { extra: { resourceAdapters: registry } });
  assert.equal(await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides), "settled");
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
  assert.deepEqual(
    deps.log.prepareCalls[0][3],
    {
      pinnedWorkflow: run.compilation.workflow,
      /* The guardian reads the verified manifest for its BF16 precondition. */
      modelManifest: run.payload.modelManifest,
      forceUnload: true,
      minFreeBytes: 32 * 1024 ** 3,
      /* An LTX load is a clip: the guardian releases the planner brain before it (D6). */
      render: { workload: "clip", runId: run.job.id, projectId: run.job.projectId, shotId: run.job.shotId, packageId: run.payload.package.artifactId },
      /* The worker holds the heavy slot with nothing submitted: it opts in to a memory-mode switch. */
      memoryPolicySwitch: { jobId: run.job.id },
    },
  );

  const bad = await createLocationRun({ engine: "ltx" });
  const badState = { owner: null, output: null, claims: [], adoptions: [], failures: [] };
  const badRegistry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    { ...locationAdapter(badState), enginePreparation: (payload) => ({ engine: payload.engine, skipFree: false, minFreeBytes: -1 }) },
  ]);
  const badClaim = await claimRun(bad, "package-ltx-bad-floor", { resourceAdapters: badRegistry });
  const badDeps = dependencies(bad, { extra: { resourceAdapters: badRegistry } });
  assert.equal(await worker.runWorkflowPackageJob(badClaim.claimed, badClaim.context, badDeps.overrides), "settled");
  assert.equal(jobs.getJob(bad.job.id).status, "failed");
  assert.match(jobs.getJob(bad.job.id).lastError, /invalid engine preparation policy/i);
  assert.equal(badDeps.log.prepare, 0);
});

test("an explicit Qwen Workflow Package uses strict heavy preparation under the shared lease", async () => {
  const run = await createLocationRun({ engine: "qwen-image-edit" });
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-qwen-heavy-prepare", {
    resourceAdapters: registry,
  });
  let telemetry = null;
  const deps = dependencies(run, {
    extra: {
      resourceAdapters: registry,
      recordAttempt(input) {
        telemetry = input;
        return true;
      },
    },
  });

  const outcome = await worker.runWorkflowPackageJob(
    claim.claimed,
    claim.context,
    deps.overrides,
  );

  assert.equal(outcome, "settled");
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
  assert.equal(deps.log.prepare, 0);
  assert.equal(deps.log.prepareHeavy, 1);
  assert.equal(deps.log.queue, 1);
  assert.equal(
    telemetry.engine,
    "qwen-image-edit",
    "accepted telemetry must receive the immutable payload engine",
  );
  assert.deepEqual(
    deps.log.cleanupEngines,
    ["qwen-image-edit"],
    "terminal cleanup must receive the immutable heavy engine, not infer it from z-image residency",
  );
  assert.deepEqual(state.output, OUTPUT);
  assert.deepEqual(state.failures, []);
});

test("an explicit LTX Workflow Package uses pinned-graph preparation and LTX cleanup", async () => {
  const run = await createLocationRun({ engine: "ltx" });
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-ltx-prepare", {
    resourceAdapters: registry,
  });
  const deps = dependencies(run, {
    extra: { resourceAdapters: registry },
  });

  const outcome = await worker.runWorkflowPackageJob(
    claim.claimed,
    claim.context,
    deps.overrides,
  );

  assert.equal(outcome, "settled");
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
  assert.equal(deps.log.prepare, 1);
  assert.equal(deps.log.prepareHeavy ?? 0, 0);
  assert.equal(deps.log.prepareCalls[0][0], "ltx");
  assert.equal(deps.log.prepareCalls[0][1], false);
  assert.deepEqual(
    deps.log.prepareCalls[0][3],
    {
      pinnedWorkflow: run.compilation.workflow,
      /* The guardian reads the verified manifest for its BF16 precondition. */
      modelManifest: run.payload.modelManifest,
      /* An LTX load is a clip: the guardian releases the planner brain before it (D6). */
      render: { workload: "clip", runId: run.job.id, projectId: run.job.projectId, shotId: run.job.shotId, packageId: run.payload.package.artifactId },
      /* The worker holds the heavy slot with nothing submitted: it opts in to a memory-mode switch. */
      memoryPolicySwitch: { jobId: run.job.id },
    },
  );
  assert.deepEqual(deps.log.cleanupEngines, ["ltx"]);
  assert.deepEqual(state.output, OUTPUT);
  assert.deepEqual(state.failures, []);
});

test("a rejected Qwen Workflow Package uses unconditional heavy terminal cleanup", async () => {
  const run = await createLocationRun({ engine: "qwen-image-edit" });
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const claim = await claimRun(run, "package-qwen-terminal-failure", {
    resourceAdapters: registry,
  });
  const deps = dependencies(run, {
    queue: async (_source, _compilation, queueOptions) => {
      await queueOptions.beforeSubmit?.();
      throw new ComfyError("Qwen submission rejected.", 400);
    },
    extra: { resourceAdapters: registry },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "settled",
  );
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.equal(deps.log.prepareHeavy, 1);
  assert.deepEqual(deps.log.cleanupEngines, ["qwen-image-edit"]);
  assert.deepEqual(state.failures, [run.job.id]);
});

test("Qwen output-receipt replay preserves engine-aware terminal cleanup", async () => {
  const run = await createLocationRun({ engine: "qwen-image-edit" });
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    locationAdapter(state),
  ]);
  const firstClaim = await claimRun(run, "package-qwen-output-replay", {
    resourceAdapters: registry,
  });
  const first = dependencies(run, {
    extra: {
      resourceAdapters: registry,
      afterOutputReceipt() {
        throw new Error("crash after Qwen output receipt");
      },
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(
      firstClaim.claimed,
      firstClaim.context,
      first.overrides,
    ),
    "held",
  );
  assert.equal(first.log.free, 0);

  expireRun(run.job.id);
  const replayClaim = await claimRun(run, "package-qwen-output-replay", {
    resourceAdapters: registry,
  });
  const replay = dependencies(run, {
    queue: async () => assert.fail("receipt replay must not submit"),
    observe: async () => assert.fail("receipt replay must not observe ComfyUI"),
    historyReader: async () => assert.fail("receipt replay must not read history"),
    extra: { resourceAdapters: registry },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(
      replayClaim.claimed,
      replayClaim.context,
      replay.overrides,
    ),
    "settled",
  );
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
  assert.deepEqual(replay.log.cleanupEngines, ["qwen-image-edit"]);
  assert.deepEqual(state.output, OUTPUT);
});

test("Qwen terminal-intent replay preserves engine-aware failure cleanup", async () => {
  const run = await createLocationRun({ engine: "qwen-image-edit" });
  const state = {
    owner: null,
    output: null,
    claims: [],
    adoptions: [],
    failures: [],
  };
  const baseAdapter = locationAdapter(state);
  const unavailableRegistry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    {
      ...baseAdapter,
      async fail() {
        throw new Error("location store temporarily unavailable");
      },
    },
  ]);
  const firstClaim = await claimRun(run, "package-qwen-terminal-replay", {
    resourceAdapters: unavailableRegistry,
  });
  const first = dependencies(run, {
    queue: async (_source, _compilation, queueOptions) => {
      await queueOptions.beforeSubmit?.();
      throw new ComfyError("Qwen submission rejected.", 400);
    },
    extra: { resourceAdapters: unavailableRegistry },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(
      firstClaim.claimed,
      firstClaim.context,
      first.overrides,
    ),
    "held",
  );
  assert.equal(first.log.free, 0);
  assert.equal(
    jobs.getJob(run.job.id).result.workflowPackageTerminalIntent.status,
    "failed",
  );

  const recoveredRegistry = resourceAdapters.defineWorkflowPackageResourceAdapters([
    baseAdapter,
  ]);
  expireRun(run.job.id);
  const replayClaim = await claimRun(run, "package-qwen-terminal-replay", {
    resourceAdapters: recoveredRegistry,
  });
  const replay = dependencies(run, {
    queue: async () => assert.fail("terminal-intent replay must not submit"),
    observe: async () => assert.fail("terminal-intent replay must not observe ComfyUI"),
    historyReader: async () => assert.fail("terminal-intent replay must not read history"),
    extra: {
      resourceAdapters: recoveredRegistry,
      prepareHeavy: async () => assert.fail("terminal-intent replay must not prepare Qwen"),
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(
      replayClaim.claimed,
      replayClaim.context,
      replay.overrides,
    ),
    "settled",
  );
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.deepEqual(replay.log.cleanupEngines, ["qwen-image-edit"]);
  assert.deepEqual(state.failures, [run.job.id]);
});

test("worker terminal failure holds while an inconsistent Shot still carries the exact Run owner", async () => {
  const run = await createProjectKeyframeRun({ suffix: "worker-retained-owner" });
  const claim = await claimRun(run, "package-project-keyframe-retained-owner");
  const first = dependencies(run, {
    extra: {
      async compile() {
        await projects.updateShot(run.project.id, run.shot.id, {
          status: "rendering",
          stage: "clip",
        });
        throw new Error("Compilation failed after Shot lifecycle drift.");
      },
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(
      claim.claimed,
      claim.context,
      first.overrides,
    ),
    "held",
  );
  const heldJob = jobs.getJob(run.job.id);
  assert.equal(heldJob.status, "running");
  assert.equal(heldJob.result.workflowPackageTerminalIntent.status, "failed");
  assert.match(
    heldJob.result.workflowPackageHold.reason,
    /terminal cleanup retained the exact Run owner/i,
  );
  assert.equal(first.log.free, 0);
  assert.deepEqual(first.log.finalized, []);
  assert.equal(
    (await projects.getProject(run.project.id)).shots[0].promptId,
    run.job.id,
  );

  await projects.updateShot(run.project.id, run.shot.id, { stage: "keyframe" });
  const recoveryClaim = await reclaim(
    run,
    "package-project-keyframe-retained-owner",
  );
  const recovery = dependencies(run, {
    queue: async () => assert.fail("terminal-intent replay must not submit"),
    observe: async () => assert.fail("terminal-intent replay must not observe"),
    historyReader: async () => assert.fail("terminal-intent replay must not read history"),
  });
  assert.equal(
    await worker.runWorkflowPackageJob(
      recoveryClaim.claimed,
      recoveryClaim.context,
      recovery.overrides,
    ),
    "settled",
  );
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.equal(
    (await projects.getProject(run.project.id)).shots[0].promptId,
    null,
  );
});

test("worker terminal failure settles stale cleanup after proving another owner won", async () => {
  const run = await createRun();
  const claim = await claimRun(run, "package-stale-successor-owner");
  const successorRunId = "successor-item-render-run";
  const deps = dependencies(run, {
    extra: {
      async compile() {
        await items.updateItem(run.item.id, { promptId: successorRunId });
        throw new Error("Compilation failed after ownership changed.");
      },
    },
  });

  assert.equal(
    await worker.runWorkflowPackageJob(
      claim.claimed,
      claim.context,
      deps.overrides,
    ),
    "settled",
  );
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.equal((await items.getItem(run.item.id)).promptId, successorRunId);
  assert.equal(deps.log.free, 0, "compilation failed before GPU reservation");
  assert.deepEqual(deps.log.finalized, ["failed"]);
  await items.updateItem(run.item.id, { promptId: null });
});

test("a lost POST response is never replayed and exact terminal parity recovers it", async () => {
  const run = await createRun();
  const firstClaim = await claimRun(run, "package-ambiguous");
  const log = {
    queue: 0, prepare: 0, free: 0, renew: 0, release: 0,
    attempts: 0, finalized: [],
  };
  const first = dependencies(run, {
    log,
    queue: async (_source, _compilation, queueOptions) => {
      await queueOptions.beforeSubmit?.();
      log.queue += 1;
      throw new ComfyPromptSubmissionAmbiguousError(
        "response lost after POST",
        run.job.id,
      );
    },
    observe: async () => ({ state: "absent" }),
  });
  assert.equal(
    await worker.runWorkflowPackageJob(firstClaim.claimed, firstClaim.context, first.overrides),
    "held",
  );
  assert.equal(log.queue, 1);
  assert.equal(log.attempts, 0, "ambiguous absence is not accepted telemetry");
  assert.equal(
    runtime.readWorkflowPackageRuntimeCheckpoint({
      runId: run.job.id,
      evidenceEpoch: run.payload.evidenceEpoch,
    }).submitted.state,
    "pending",
  );

  const secondClaim = await reclaim(run, "package-ambiguous");
  const second = dependencies(run, {
    log,
    queue: async () => {
      throw new Error("recovery must never POST again");
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(secondClaim.claimed, secondClaim.context, second.overrides),
    "settled",
  );
  assert.equal(log.queue, 1);
  assert.equal(log.attempts, 1);
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
});

test("a durable rejection intent replays cleanup after item-store failure without re-POSTing", async () => {
  const prior = { filename: "prior.png", subfolder: "item-library/prior", type: "output" };
  const run = await createRun({ priorImage: prior });
  const firstClaim = await claimRun(run, "package-rejected-cleanup");
  const first = dependencies(run, {
    queue: async (_source, _compilation, queueOptions) => {
      await queueOptions.beforeSubmit?.();
      throw new ComfyError("ComfyUI rejected the exact workflow.", 400);
    },
    extra: {
      resourceAdapters: resourceAdapters.defineWorkflowPackageResourceAdapters([
        {
          ...resourceAdapters.ITEM_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
          async fail() {
            throw new Error("item store temporarily unavailable");
          },
        },
      ]),
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(firstClaim.claimed, firstClaim.context, first.overrides),
    "held",
  );
  assert.equal(jobs.getJob(run.job.id).status, "running");
  assert.equal(
    jobs.getJob(run.job.id).result.workflowPackageTerminalIntent.kind,
    "submission-rejected",
  );
  assert.equal((await items.getItem(run.item.id)).promptId, run.job.id);

  const recoveryClaim = await reclaim(run, "package-rejected-cleanup");
  const recovery = dependencies(run, {
    queue: async () => { throw new Error("durable rejection must never re-POST"); },
    observe: async () => { throw new Error("terminal cleanup must not observe ComfyUI"); },
    historyReader: async () => { throw new Error("terminal cleanup must not read history"); },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(
      recoveryClaim.claimed,
      recoveryClaim.context,
      recovery.overrides,
    ),
    "settled",
  );
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  const item = await items.getItem(run.item.id);
  assert.equal(item.promptId, null);
  assert.deepEqual(item.image, prior);
});

test("an unexpected returned prompt id is durably cancelled and reconciled without adoption", async () => {
  const prior = { filename: "prior.png", subfolder: "item-library/prior", type: "output" };
  const run = await createRun({ priorImage: prior });
  const foreignPromptId = "unexpected-comfy-prompt-id";
  const firstClaim = await claimRun(run, "package-unexpected-prompt");
  const cancelled = [];
  const first = dependencies(run, {
    queue: async (_source, _compilation, queueOptions) => {
      await queueOptions.beforeSubmit?.();
      return { promptId: foreignPromptId, number: 1 };
    },
    extra: {
      cancel: async (promptId) => { cancelled.push(promptId); },
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(firstClaim.claimed, firstClaim.context, first.overrides),
    "held",
  );
  assert.equal(
    jobs.getJob(run.job.id).result.workflowPackageUnexpectedPrompt.promptId,
    foreignPromptId,
  );
  assert.equal(
    runtime.readWorkflowPackageRuntimeCheckpoint({
      runId: run.job.id,
      evidenceEpoch: run.payload.evidenceEpoch,
    }).submitted.state,
    "pending",
  );

  const recoveryClaim = await reclaim(run, "package-unexpected-prompt");
  const observed = [];
  const recovery = dependencies(run, {
    queue: async () => { throw new Error("unexpected-id recovery must not re-POST"); },
    observe: async (promptId) => {
      observed.push(promptId);
      return { state: "absent" };
    },
    extra: {
      cancel: async (promptId) => { cancelled.push(promptId); },
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(
      recoveryClaim.claimed,
      recoveryClaim.context,
      recovery.overrides,
    ),
    "settled",
  );
  assert.deepEqual(new Set(observed), new Set([run.job.id, foreignPromptId]));
  assert.ok(cancelled.includes(run.job.id));
  assert.ok(cancelled.includes(foreignPromptId));
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  const item = await items.getItem(run.item.id);
  assert.equal(item.promptId, null);
  assert.deepEqual(item.image, prior);
});

test("an ambiguous terminal graph mismatch never creates a false accepted receipt", async () => {
  const run = await createRun();
  const firstClaim = await claimRun(run, "package-mismatch");
  const first = dependencies(run, {
    queue: async (_source, _compilation, queueOptions) => {
      await queueOptions.beforeSubmit?.();
      throw new ComfyPromptSubmissionAmbiguousError("lost", run.job.id);
    },
    observe: async () => ({ state: "absent" }),
  });
  await worker.runWorkflowPackageJob(firstClaim.claimed, firstClaim.context, first.overrides);

  const secondClaim = await reclaim(run, "package-mismatch");
  const mismatch = dependencies(run, {
    history: terminalHistory(run.job.id, run.compilation.workflow, { mismatch: true }),
    queue: async () => { throw new Error("must not POST"); },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(secondClaim.claimed, secondClaim.context, mismatch.overrides),
    "settled",
  );
  const checkpoint = runtime.readWorkflowPackageRuntimeCheckpoint({
    runId: run.job.id,
    evidenceEpoch: run.payload.evidenceEpoch,
  });
  assert.equal(checkpoint.submitted.state, "pending");
  assert.equal(checkpoint.executed.state, "pending");
  assert.equal(jobs.getJob(run.job.id).status, "failed");
});

test("terminal observation with unavailable history holds every lease and receipt pending", async () => {
  const run = await createRun();
  const claim = await claimRun(run, "package-history-unavailable");
  const deps = dependencies(run, {
    historyReader: async () => null,
    extra: {
      recordAttempt: () => {
        deps.log.attempts += 1;
        return false;
      },
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "held",
  );
  assert.equal(jobs.getJob(run.job.id).status, "running");
  assert.equal(deps.log.free, 0);
  assert.equal(deps.log.release, 0);
  const checkpoint = runtime.readWorkflowPackageRuntimeCheckpoint({
    runId: run.job.id,
    evidenceEpoch: run.payload.evidenceEpoch,
  });
  assert.equal(checkpoint.submitted.state, "present");
  assert.equal(checkpoint.executed.state, "pending");
  assert.equal(checkpoint.outputs.length, 0);
  assert.equal(
    jobs.getJob(run.job.id).result.workflowPackageTelemetry,
    undefined,
    "a dead-lettered attempt remains eligible for accepted replay",
  );

  const recovery = await reclaim(run, "package-history-unavailable");
  const recovered = dependencies(run, {
    queue: async () => { throw new Error("accepted recovery must not POST"); },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(recovery.claimed, recovery.context, recovered.overrides),
    "settled",
  );
  assert.equal(
    jobs.getJob(run.job.id).result.workflowPackageTelemetry.attemptRecorded,
    true,
  );
});

test("output receipt survives a crash before item adoption and replays without history", async () => {
  const run = await createRun();
  const firstClaim = await claimRun(run, "package-output-replay");
  const first = dependencies(run, {
    extra: {
      afterOutputReceipt() {
        throw new Error("crash after output receipt");
      },
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(firstClaim.claimed, firstClaim.context, first.overrides),
    "held",
  );
  assert.equal((await items.getItem(run.item.id)).promptId, run.job.id);
  assert.equal(
    runtime.readWorkflowPackageRuntimeCheckpoint({
      runId: run.job.id,
      evidenceEpoch: run.payload.evidenceEpoch,
    }).outputs[0].state,
    "present",
  );

  const secondClaim = await reclaim(run, "package-output-replay");
  const second = dependencies(run, {
    queue: async () => { throw new Error("must not POST"); },
    historyReader: async () => { throw new Error("receipt replay must not read history"); },
    observe: async () => { throw new Error("receipt replay must not observe ComfyUI"); },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(secondClaim.claimed, secondClaim.context, second.overrides),
    "settled",
  );
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
  assert.deepEqual((await items.getItem(run.item.id)).image, OUTPUT);
});

test("receipt-bound output bytes are re-hashed before crash-recovery adoption", async () => {
  const prior = { filename: "prior.png", subfolder: "item-library/prior", type: "output" };
  const run = await createRun({ priorImage: prior });
  const firstClaim = await claimRun(run, "package-output-byte-guard");
  const first = dependencies(run, {
    extra: {
      afterOutputReceipt() {
        throw new Error("crash after output receipt");
      },
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(firstClaim.claimed, firstClaim.context, first.overrides),
    "held",
  );

  const changedClaim = await reclaim(run, "package-output-byte-guard");
  const changed = dependencies(run, {
    queue: async () => { throw new Error("receipt recovery must not POST"); },
    historyReader: async () => { throw new Error("receipt recovery must not read history"); },
    observe: async () => { throw new Error("receipt recovery must not observe ComfyUI"); },
    extra: {
      identifyArtifact: async () => ({
        sha256: "e".repeat(64),
        byteLength: ARTIFACT.byteLength + 1,
      }),
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(changedClaim.claimed, changedClaim.context, changed.overrides),
    "held",
  );
  assert.equal(changed.log.free, 0);
  assert.equal(changed.log.release, 0);
  assert.equal(jobs.getJob(run.job.id).status, "running");
  assert.match(
    jobs.getJob(run.job.id).result.workflowPackageHold.reason,
    /output bytes changed before item adoption/i,
  );
  assert.deepEqual((await items.getItem(run.item.id)).image, prior);
  assert.equal((await items.getItem(run.item.id)).promptId, run.job.id);

  const restoredClaim = await reclaim(run, "package-output-byte-guard");
  const restored = dependencies(run, {
    queue: async () => { throw new Error("receipt recovery must not POST"); },
    historyReader: async () => { throw new Error("receipt recovery must not read history"); },
    observe: async () => { throw new Error("receipt recovery must not observe ComfyUI"); },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(restoredClaim.claimed, restoredClaim.context, restored.overrides),
    "settled",
  );
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
  assert.deepEqual((await items.getItem(run.item.id)).image, OUTPUT);
});

test("a stale generation cannot adopt, free, or terminalize after acceptance", async () => {
  const run = await createRun();
  const firstClaim = await claimRun(run, "package-stale");
  const first = dependencies(run, {
    extra: {
      afterSubmissionAccepted() {
        jobs.bootWorkerGeneration("package-stale");
      },
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(firstClaim.claimed, firstClaim.context, first.overrides),
    "detached",
  );
  assert.equal(first.log.free, 0);
  assert.equal(first.log.finalized.length, 0);
  assert.equal(jobs.getJob(run.job.id).status, "running");
  assert.equal((await items.getItem(run.item.id)).promptId, run.job.id);

  const successor = await reclaim(run, "package-stale");
  const recovered = dependencies(run, {
    queue: async () => { throw new Error("accepted recovery must not POST"); },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(successor.claimed, successor.context, recovered.overrides),
    "settled",
  );
  assert.equal(jobs.getJob(run.job.id).status, "succeeded");
});

test("accepted recovery survives source divergence until terminal evidence", async () => {
  const prior = { filename: "prior.png", subfolder: "item-library/prior", type: "output" };
  const run = await createRun({ priorImage: prior });
  const firstClaim = await claimRun(run, "package-diverged-after-post");
  const first = dependencies(run, {
    extra: {
      afterSubmissionAccepted() {
        throw new Error("crash after accepted receipt");
      },
    },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(firstClaim.claimed, firstClaim.context, first.overrides),
    "held",
  );
  await items.updateItem(run.item.id, { description: "Source edited after accepted POST." });

  const waitingClaim = await reclaim(run, "package-diverged-after-post");
  const waiting = dependencies(run, {
    observe: async () => ({ state: "absent" }),
    queue: async () => { throw new Error("accepted recovery must not POST"); },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(waitingClaim.claimed, waitingClaim.context, waiting.overrides),
    "held",
  );
  assert.equal(waiting.log.free, 0);
  assert.equal(jobs.getJob(run.job.id).status, "running");
  assert.deepEqual((await items.getItem(run.item.id)).image, prior);

  const terminalClaim = await reclaim(run, "package-diverged-after-post");
  const terminal = dependencies(run, {
    queue: async () => { throw new Error("accepted recovery must not POST"); },
  });
  assert.equal(
    await worker.runWorkflowPackageJob(terminalClaim.claimed, terminalClaim.context, terminal.overrides),
    "settled",
  );
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.deepEqual((await items.getItem(run.item.id)).image, prior);
  assert.equal(terminal.log.free, 1);
});

test("a brief loss of contact with ComfyUI is not reported as a fault", async () => {
  /*
   * MEASURED, not guessed. On 2026-08-24 the job ledger held six recorded
   * `workflowPackageHold` reasons. All six had cleared and all six Runs had
   * SUCCEEDED -- six for six, the hold was wrong. One of them was an item the
   * owner was watching, which showed "ComfyUI observation is indeterminate:
   * ComfyUI did not respond within 5000ms" over a render that was fine.
   *
   * An indeterminate observation means the WATCHER could not read ComfyUI. It
   * says nothing about the Run. Idle /queue answers in under 1.4 ms, so the
   * window only closes when ComfyUI's Python event loop is blocked by a
   * saturated GPU -- which is precisely when a render is healthiest.
   *
   * Two consecutive misses must therefore change nothing the producer sees.
   */
  const run = await createRun();
  const claim = await claimRun(run, "package-indeterminate-blip");

  let calls = 0;
  const deps = dependencies(run, {
    observe: async () => {
      calls += 1;
      if (calls <= 2) {
        return { state: "indeterminate", error: "ComfyUI did not respond within 15000ms" };
      }
      return {
        state: "terminal",
        status: { phase: "completed", output: null, error: null, queuePosition: -1 },
      };
    },
  });

  const outcome = await worker.runWorkflowPackageJob(
    claim.claimed,
    claim.context,
    deps.overrides,
  );
  assert.notEqual(
    outcome,
    "held",
    "two consecutive misses must be tolerated; the third observation settled the Run",
  );
  assert.ok(calls >= 3, `the loop must keep polling through a blip; observed ${calls} calls`);

  const job = jobs.getJob(run.job.id);
  assert.equal(
    job.result.workflowPackageHold ?? null,
    null,
    "nothing should be shown to the producer for a blip that resolved",
  );
});

test("a sustained loss of contact IS reported, and says what it does and does not know", async () => {
  /*
   * The other half. Tolerating a blip must not mean tolerating an outage --
   * otherwise a genuinely unreachable ComfyUI leaves a Run silently unwatched.
   *
   * The message matters as much as the hold: it reports what the WATCHER can
   * see and explicitly declines to pass verdict on the Run, because the previous
   * wording read as a render failure and was wrong every recorded time.
   */
  const run = await createRun();
  const claim = await claimRun(run, "package-indeterminate-sustained");

  const deps = dependencies(run, {
    observe: async () => ({
      state: "indeterminate",
      error: "ComfyUI did not respond within 15000ms",
    }),
  });

  assert.equal(
    await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides),
    "held",
    "an observation that never succeeds must eventually surface",
  );
  const held = jobs.getJob(run.job.id);
  const reason = held.result.workflowPackageHold?.reason ?? "";
  assert.match(reason, /consecutive/i, "the reason must say it persisted, not that it happened once");
  assert.match(
    reason,
    /may still be running|not a verdict/i,
    "and must not present a watcher failure as a render failure",
  );
  // The held Run keeps its lease; the GPU queue is one job at a time, so the
  // next test's claim would find nothing. Tear it down the way the others do.
  jobs.updateJob(run.job.id, {
    status: "failed",
    lastError: "Fixture teardown after proving the sustained-loss hold.",
    leaseOwner: null,
    leaseExpiresAt: null,
    workerGeneration: null,
    finishedAt: new Date().toISOString(),
  });
});

/*
 * A LOST PROMPT SETTLES; IT DOES NOT HOLD FOREVER (2026-09-05).
 *
 * "Absent" is ComfyUI answering /queue and holding the accepted prompt in
 * neither queue nor history. A ComfyUI restart does that to every prompt it had
 * accepted, and nothing brings one back. Until this test the worker held such
 * a run on every claim: one sat "running" for an hour at forty-four attempts
 * with the whole queue behind it, and only the owner's stop ended it. The
 * count is per claim and durable, gated by a minimum span so a burst of
 * re-claims (worker supersessions under hot reload) cannot count as time, and
 * an ACTIVE observation clears it. Every rule was broken on purpose and
 * watched fail. (This said "any observation that is not absent clears it"
 * until 2026-09-26; the code never did. An indeterminate observation leaves
 * the count, and a terminal one goes to history and leaves it too: see the
 * last test here.)
 */
function absentObservation() {
  return { state: "absent", status: { phase: "idle", output: null, error: null, queuePosition: -1 } };
}
function activeObservation() {
  return { state: "active", status: { phase: "running", output: null, error: null, queuePosition: 0 } };
}
function lostRunDeps(run, registry, { at, observe, queue, historyReader }) {
  return dependencies(run, {
    observe,
    ...(queue ? { queue } : {}),
    ...(historyReader ? { historyReader } : {}),
    extra: {
      resourceAdapters: registry,
      compile: (request) => compileWorkflowPackage(request, conditionedCatalogOptions),
      now: () => new Date(at),
    },
  });
}

test("an accepted prompt ComfyUI no longer holds settles as lost on the third absent claim, and not before", async () => {
  const run = await createConditionedLocationRun();
  const state = { owner: null, output: null, claims: [], adoptions: [], failures: [] };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([locationAdapter(state)]);
  const absence = () => jobs.getJob(run.job.id).result.workflowPackageAcceptedPromptAbsence;
  const holdReason = () => jobs.getJob(run.job.id).result.workflowPackageHold?.reason ?? "";

  // Claim 1 submits, then finds the prompt gone: held, and the count starts.
  const first = await claimRun(run, "package-lost-1", { resourceAdapters: registry });
  const firstDeps = lostRunDeps(run, registry, { at: "2026-09-05T00:00:00.000Z", observe: async () => absentObservation() });
  assert.equal(await worker.runWorkflowPackageJob(first.claimed, first.context, firstDeps.overrides), "held");
  assert.equal(firstDeps.log.queue, 1, "the first claim submits once");
  assert.equal(jobs.getJob(run.job.id).status, "running");
  assert.equal(jobs.getJob(run.job.id).result.workflowPackageSubmission.phase, "accepted");
  assert.deepEqual(absence(), { contractVersion: 1, streak: 1, firstObservedAt: "2026-09-05T00:00:00.000Z", lastObservedAt: "2026-09-05T00:00:00.000Z" });
  assert.match(holdReason(), /absent without terminal history evidence \(1 of 3 checks/);
  assert.deepEqual(state.failures, [], "one absent read is not a verdict");

  // Claim 2, fifty seconds on: the span is already enough, the COUNT is not. Still held, never re-POSTed.
  const second = await reclaim(run, "package-lost-2");
  const secondDeps = lostRunDeps(run, registry, { at: "2026-09-05T00:00:50.000Z", observe: async () => absentObservation(), queue: async () => assert.fail("recovery of an accepted submission must not submit again") });
  assert.equal(await worker.runWorkflowPackageJob(second.claimed, second.context, secondDeps.overrides), "held", "two absent claims are not three");
  assert.equal(absence().streak, 2);
  assert.equal(absence().firstObservedAt, "2026-09-05T00:00:00.000Z", "the first sighting is kept");
  assert.match(holdReason(), /\(2 of 3 checks/);
  assert.deepEqual(state.failures, []);

  // Claim 3: settled as lost, with the receipt, the input's terminal evidence and the resource released.
  const third = await reclaim(run, "package-lost-3");
  const thirdDeps = lostRunDeps(run, registry, { at: "2026-09-05T00:00:52.000Z", observe: async () => absentObservation(), queue: async () => assert.fail("no re-POST") });
  assert.equal(await worker.runWorkflowPackageJob(third.claimed, third.context, thirdDeps.overrides), "settled");
  const terminal = jobs.getJob(run.job.id);
  assert.equal(terminal.status, "failed");
  assert.match(terminal.lastError, /neither the accepted prompt nor a history for it across 3 checks over 52s; the render is lost/);
  assert.match(terminal.lastError, /Render the item again/);
  assert.equal(terminal.result.workflowPackageTerminalIntent.kind, "execution-lost");
  assert.equal(terminal.result.workflowPackageHold, null);
  assert.deepEqual(state.failures, [run.job.id], "the resource's exact Run owner is released so the item can be rendered again");
  const cleaned = runInputs.readWorkflowPackageRunInputs(run.job.id)[0];
  assert.equal(cleaned.state, "deleted");
  const receipt = db.prepare("SELECT state, payload_json FROM generation_receipt_events WHERE event_id = ?").get(cleaned.terminalHistoryEventId);
  assert.equal(receipt.state, "failed");
  assert.equal(JSON.parse(receipt.payload_json).failureKind, "execution-failed");
  assert.match(JSON.parse(receipt.payload_json).reason, /the render is lost/);
  assert.deepEqual(thirdDeps.log.finalized, ["failed"]);
});

test("a burst of absent re-claims is not time: three claims in two seconds hold, and the fourth after the span settles", async () => {
  const run = await createConditionedLocationRun();
  const state = { owner: null, output: null, claims: [], adoptions: [], failures: [] };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([locationAdapter(state)]);
  const absence = () => jobs.getJob(run.job.id).result.workflowPackageAcceptedPromptAbsence;

  const first = await claimRun(run, "package-lost-burst-1", { resourceAdapters: registry });
  const firstDeps = lostRunDeps(run, registry, { at: "2026-09-05T00:00:00.000Z", observe: async () => absentObservation() });
  assert.equal(await worker.runWorkflowPackageJob(first.claimed, first.context, firstDeps.overrides), "held");
  for (const [n, at] of [[2, "2026-09-05T00:00:01.000Z"], [3, "2026-09-05T00:00:02.000Z"]]) {
    const claim = await reclaim(run, `package-lost-burst-${n}`);
    const deps = lostRunDeps(run, registry, { at, observe: async () => absentObservation(), queue: async () => assert.fail("no re-POST") });
    assert.equal(await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides), "held", `claim ${n} two seconds in is held: worker supersessions under hot reload claim seconds apart`);
    assert.equal(absence().streak, n);
  }
  assert.equal(jobs.getJob(run.job.id).status, "running");
  assert.deepEqual(state.failures, []);

  const fourth = await reclaim(run, "package-lost-burst-4");
  const fourthDeps = lostRunDeps(run, registry, { at: "2026-09-05T00:00:46.000Z", observe: async () => absentObservation(), queue: async () => assert.fail("no re-POST") });
  assert.equal(await worker.runWorkflowPackageJob(fourth.claimed, fourth.context, fourthDeps.overrides), "settled");
  assert.equal(jobs.getJob(run.job.id).status, "failed");
  assert.match(jobs.getJob(run.job.id).lastError, /across 4 checks over 46s/);
  assert.deepEqual(state.failures, [run.job.id]);
});

test("an active observation clears the lost-prompt count", async () => {
  const run = await createConditionedLocationRun();
  const state = { owner: null, output: null, claims: [], adoptions: [], failures: [] };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([locationAdapter(state)]);
  const absence = () => jobs.getJob(run.job.id).result.workflowPackageAcceptedPromptAbsence;

  const first = await claimRun(run, "package-lost-reset-1", { resourceAdapters: registry });
  const firstDeps = lostRunDeps(run, registry, { at: "2026-09-05T00:00:00.000Z", observe: async () => absentObservation() });
  assert.equal(await worker.runWorkflowPackageJob(first.claimed, first.context, firstDeps.overrides), "held");
  assert.equal(absence().streak, 1);

  // Claim 2 sees the prompt ACTIVE once, then absent: the count restarts at one, from now.
  let reads = 0;
  const second = await reclaim(run, "package-lost-reset-2");
  const secondDeps = lostRunDeps(run, registry, { at: "2026-09-05T00:00:30.000Z", observe: async () => (reads++ === 0 ? activeObservation() : absentObservation()), queue: async () => assert.fail("no re-POST") });
  assert.equal(await worker.runWorkflowPackageJob(second.claimed, second.context, secondDeps.overrides), "held");
  assert.deepEqual(absence(), { contractVersion: 1, streak: 1, firstObservedAt: "2026-09-05T00:00:30.000Z", lastObservedAt: "2026-09-05T00:00:30.000Z" }, "an active sighting clears the count; the next absent one starts it again");

  // Claim 3, seventy seconds after the first absent read and three absent claims in all: still held, because the count is consecutive.
  const third = await reclaim(run, "package-lost-reset-3");
  const thirdDeps = lostRunDeps(run, registry, { at: "2026-09-05T00:01:10.000Z", observe: async () => absentObservation(), queue: async () => assert.fail("no re-POST") });
  assert.equal(await worker.runWorkflowPackageJob(third.claimed, third.context, thirdDeps.overrides), "held");
  assert.equal(absence().streak, 2);
  assert.equal(jobs.getJob(run.job.id).status, "running");
  assert.deepEqual(state.failures, []);
  jobs.updateJob(run.job.id, {
    status: "failed",
    lastError: "Fixture teardown after proving the lost-prompt count clears.",
    leaseOwner: null,
    leaseExpiresAt: null,
    workerGeneration: null,
    finishedAt: new Date().toISOString(),
  });
});

/*
 * THIS LANE DOES NOT CLEAR ON A TERMINAL OBSERVATION, AND THE SHOT CLIP LANE
 * DOES. A terminal read goes to history parity: a parity-checked history
 * settles the Run, and one that is unavailable, missing or malformed holds it
 * with the count exactly as it was. This was the lane's behaviour before the
 * count moved into lib/projects/accepted-prompt-absence.ts and it was kept
 * exactly; that file's header said "`terminal` clears it too" for every
 * caller until 2026-09-26, which was true only of the shot clip lane. This
 * holds the header to the value. Break-tested: clearing the count on a
 * terminal read in this lane fails it. Unifying the two lanes is a behaviour
 * change that flips this test, and it needs its own red-first reason.
 */
test("a terminal observation whose history cannot be read holds and leaves the lost-prompt count as it stood", async () => {
  const run = await createConditionedLocationRun();
  const state = { owner: null, output: null, claims: [], adoptions: [], failures: [] };
  const registry = resourceAdapters.defineWorkflowPackageResourceAdapters([locationAdapter(state)]);
  const absence = () => jobs.getJob(run.job.id).result.workflowPackageAcceptedPromptAbsence;

  const first = await claimRun(run, "package-lost-terminal-1", { resourceAdapters: registry });
  const firstDeps = lostRunDeps(run, registry, { at: "2026-09-05T00:00:00.000Z", observe: async () => absentObservation() });
  assert.equal(await worker.runWorkflowPackageJob(first.claimed, first.context, firstDeps.overrides), "held");
  const counted = { contractVersion: 1, streak: 1, firstObservedAt: "2026-09-05T00:00:00.000Z", lastObservedAt: "2026-09-05T00:00:00.000Z" };
  assert.deepEqual(absence(), counted);

  // Claim 2 reads a TERMINAL prompt whose history cannot be read: held from history, the count untouched.
  let historyReads = 0;
  const second = await reclaim(run, "package-lost-terminal-2");
  const secondDeps = lostRunDeps(run, registry, {
    at: "2026-09-05T00:00:30.000Z",
    observe: async () => ({ state: "terminal", status: { phase: "completed", output: null, error: null, queuePosition: -1 } }),
    historyReader: async () => {
      historyReads += 1;
      return null;
    },
    queue: async () => assert.fail("no re-POST"),
  });
  assert.equal(await worker.runWorkflowPackageJob(second.claimed, second.context, secondDeps.overrides), "held");
  assert.equal(historyReads, 1, "a terminal read is settled from history");
  assert.match(jobs.getJob(run.job.id).result.workflowPackageHold.reason, /history was unavailable/);
  assert.deepEqual(absence(), counted, "a terminal read leaves this lane's count exactly as it was");
  assert.equal(jobs.getJob(run.job.id).status, "running");
  assert.deepEqual(state.failures, []);
  jobs.updateJob(run.job.id, {
    status: "failed",
    lastError: "Fixture teardown after proving a terminal read leaves the lost-prompt count.",
    leaseOwner: null,
    leaseExpiresAt: null,
    workerGeneration: null,
    finishedAt: new Date().toISOString(),
  });
});

/**
 * #186 prerequisite: the engine reports interruption, while only the durable
 * artist Stop flag authorizes "stopped". Real successful output wins a late Stop.
 */
for (const scenario of [
  { name: "an explicit Stop with interrupted history", stop: "accepted", interrupted: true, expected: "stopped" },
  { name: "a Stop arriving while terminal history is read", stop: "history", interrupted: true, expected: "stopped" },
  { name: "an interruption without an artist Stop", stop: null, interrupted: true, expected: "failed" },
  { name: "a real execution error despite an artist Stop", stop: "accepted", error: "Sampler failed independently.", expected: "failed" },
  { name: "completed output racing an artist Stop", stop: "accepted", expected: "succeeded" },
]) test(`Workflow Package Stop: ${scenario.name} settles exactly once`, async () => {
  const prior = { filename: "prior.png", subfolder: "item-library/prior", type: "output" };
  const run = await createRun({ priorImage: prior });
  const claim = await claimRun(run, `package-stop-${scenario.expected}-${scenario.stop ?? "none"}`);
  const history = terminalHistory(run.job.id, run.compilation.workflow, {
    executionInterrupted: scenario.interrupted === true,
    executionError: scenario.error ?? null,
  });
  const cancelled = [];
  const failed = scenario.interrupted || scenario.error;
  const deps = dependencies(run, {
    historyReader: async () => {
      if (scenario.stop === "history") jobs.requestStopJob(run.job.id);
      return history;
    },
    observe: async () => ({
      state: "terminal",
      status: { phase: failed ? "failed" : "completed", output: null, error: failed ? "engine terminal" : null, queuePosition: -1 },
    }),
    extra: {
      afterSubmissionAccepted() {
        if (scenario.stop === "accepted") jobs.requestStopJob(run.job.id);
      },
      cancel: async (promptId) => { cancelled.push(promptId); },
    },
  });
  assert.equal(await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides), "settled");
  const settled = jobs.getJob(run.job.id);
  assert.equal(settled.status, scenario.expected);
  assert.equal(settled.stopRequested, false, "the terminal owner settles the durable Stop flag");
  assert.ok(settled.finishedAt);
  assert.equal(jobs.ownsActiveJobLease(run.job.id, claim.context), false);
  assert.equal(deps.log.free, 1);
  assert.equal(deps.log.release, 1, "the shared GPU lease is released once, after settlement");
  assert.equal(deps.log.queue, 1, "Stop never rerolls or submits again");
  assert.deepEqual(settled.payload, run.payload, "bound seed and every input stay frozen");
  assert.deepEqual(cancelled, scenario.stop === "accepted" ? [run.job.id] : []);
  // Existing telemetry has succeeded/failed outcomes; the ledger owns stopped.
  assert.deepEqual(deps.log.finalized, [scenario.expected === "succeeded" ? "succeeded" : "failed"]);
  const item = await items.getItem(run.item.id);
  assert.equal(item.promptId, null);
  assert.deepEqual(item.image, scenario.expected === "succeeded" ? OUTPUT : prior);
  const checkpoint = runtime.readWorkflowPackageRuntimeCheckpoint({
    runId: run.job.id, evidenceEpoch: run.payload.evidenceEpoch,
  });
  assert.equal(checkpoint.executed.state, "present", "the interrupted graph still has exact execution evidence");
  assert.equal(checkpoint.outputs[0].state, scenario.expected === "succeeded" ? "present" : "failed");
  if (scenario.interrupted) {
    assert.deepEqual(checkpoint.outputs[0].latestEvent.payload.evidence, {
      status: "execution-interrupted", stopRequested: scenario.stop !== null,
    });
    assert.match(settled.lastError, scenario.expected === "stopped" ? /stopped/i : /interrupted/i);
  }
  const receiptBeforeReplay = readGenerationReceipt(run.job.id);
  assert.equal(await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides), "detached",
    "a terminal job cannot be settled twice by a late invocation");
  assert.deepEqual(readGenerationReceipt(run.job.id), receiptBeforeReplay);
  assert.equal(deps.log.free, 1);
  assert.equal(deps.log.release, 1);
  assert.equal(deps.log.finalized.length, 1);
});

for (const requestedBeforeReceipt of [true, false]) test(
  `Workflow Package interruption replay preserves the Stop decision recorded before supersession (${requestedBeforeReceipt})`,
  async () => {
    const prior = { filename: "prior.png", subfolder: "item-library/prior", type: "output" };
    const run = await createRun({ priorImage: prior });
    const workerName = `package-stop-receipt-replay-${requestedBeforeReceipt}`;
    const firstClaim = await claimRun(run, workerName);
    const first = dependencies(run, {
      history: terminalHistory(run.job.id, run.compilation.workflow, { executionInterrupted: true }),
      extra: {
        afterSubmissionAccepted() {
          if (requestedBeforeReceipt) jobs.requestStopJob(run.job.id);
        },
        recordOutputFailure(input) {
          const recorded = runtime.recordWorkflowPackageOutputArtifactFailure(input);
          jobs.bootWorkerGeneration(workerName); // exactly between receipt append and terminal intent
          return recorded;
        },
      },
    });
    assert.equal(await worker.runWorkflowPackageJob(firstClaim.claimed, firstClaim.context, first.overrides), "detached");
    assert.equal(jobs.getJob(run.job.id).status, "running");
    assert.equal(jobs.getJob(run.job.id).result.workflowPackageTerminalIntent, undefined);
    assert.equal(first.log.free, 0);
    assert.equal(first.log.release, 0, "the superseded owner cannot release submitted work");
    assert.deepEqual(first.log.finalized, []);
    // A later Stop cannot rewrite a spontaneous interruption that was already receipted.
    jobs.requestStopJob(run.job.id);
    const recovery = await reclaim(run, workerName);
    const replay = dependencies(run, {
      queue: async () => assert.fail("terminal receipt recovery must never POST"),
      observe: async () => assert.fail("terminal receipt recovery must not poll"),
      historyReader: async () => assert.fail("the failed output receipt already owns the decision"),
      extra: { cancel: async () => assert.fail("terminal receipt recovery needs no new cancellation") },
    });
    assert.equal(await worker.runWorkflowPackageJob(recovery.claimed, recovery.context, replay.overrides), "settled");
    assert.equal(jobs.getJob(run.job.id).status, requestedBeforeReceipt ? "stopped" : "failed");
    assert.equal(jobs.getJob(run.job.id).result.workflowPackageTerminalIntent.status, requestedBeforeReceipt ? "stopped" : "failed");
    assert.equal(replay.log.free, 1);
    assert.equal(replay.log.release, 1);
    assert.deepEqual(replay.log.finalized, ["failed"]);
    assert.deepEqual((await items.getItem(run.item.id)).image, prior);
    assert.equal((await items.getItem(run.item.id)).promptId, null);
    assert.deepEqual(jobs.getJob(run.job.id).payload, run.payload);
  },
);

async function memoryDependencies(run, { failAppend = false, crashAfterOutput = false, failed = false } = {}) {
  const { createWorkflowExecutionMemorySession } = await import("@/lib/projects/workflow-execution-memory-server");
  const base = Date.parse("2026-07-13T23:59:00.000Z");
  let clock = base, observer;
  const memory = { probes: 0, registrations: 0, drains: 0, disposed: 0 };
  const deps = dependencies(run, {
    historyReader: async () => {
      clock = base + 30;
      const value = terminalHistory(run.job.id, run.compilation.workflow,
        failed ? { executionError: "real engine failure" } : {});
      value[run.job.id].status.messages = [
        ["execution_start", { prompt_id: run.job.id, timestamp: base + 1 }],
        [failed ? "execution_error" : "execution_success", {
          prompt_id: run.job.id, timestamp: base + 20, exception_message: "real engine failure",
        }],
      ];
      return value;
    },
    extra: {
      now: () => new Date(clock),
      executionMemory(owner) {
        const session = createWorkflowExecutionMemorySession(owner, {
          clockAlignment: "same-host",
          async readStats() {
            assert.equal(deps.log.prepare, 1, "runtime identity is frozen only after guardian preparation");
            memory.probes += 1;
            return { observedAtMs: clock, stats: {
              system: { ram_total: 1000001, argv: ["main.py", "--gpu-only"], comfyui_version: "captured-version" },
              devices: [{ name: "NVIDIA GB10", vram_total: 800001 }],
            } };
          },
          register(promptId, sink) {
            assert.equal(promptId, run.job.id); observer = sink; memory.registrations += 1;
            return {
              async drain() { memory.drains += 1; },
              dispose() { memory.disposed += 1; },
            };
          },
          ...(failAppend ? { append() { throw new Error("advisory receipt outage"); } } : {}),
        });
        // Explicit DGX fixture: the test host's physical GPU is irrelevant to this owner path.
        return { ...session, start: (input) => session.start({ ...input, profileId: "dgx-spark" }) };
      },
      afterOutputReceipt: crashAfterOutput ? () => { throw new Error("hold after output receipt"); } : undefined,
    },
  });
  deps.overrides.queue = async (_source, _compilation, queueOptions) => {
    await queueOptions.beforeSubmit?.();
    observer.onBaseline({ atMs: clock, hostMemory: { memAvailableBytes: 900001, memFreeBytes: 700003, swapFreeBytes: 300007 } });
    clock = base + 10;
    observer.onSample({ promptId: run.job.id, requestedAtMs: base + 9, observedAtMs: clock,
      stats: { system: {}, devices: [{ vram_total: 800001, vram_free: 200001 }] },
      hostMemory: null, error: null });
    deps.log.queue += 1;
    return { promptId: run.job.id, number: 1 };
  };
  return { ...deps, memory, advance(value) { clock = base + value; } };
}

test("execution memory survives a held output replay without probing or submitting again and seals before free", async () => {
  const run = await createRun();
  const firstClaim = await claimRun(run, "package-memory-held-replay");
  const first = await memoryDependencies(run, { crashAfterOutput: true });
  assert.equal(await worker.runWorkflowPackageJob(firstClaim.claimed, firstClaim.context, first.overrides), "held");
  const captured = jobs.getJob(run.job.id).result.executionMemoryCheckpoint;
  assert.ok(captured);
  assert.equal(captured.watch.finalized, null, "hold must leave the capture resumable");
  assert.equal(first.memory.probes, 1);
  assert.equal(first.memory.drains, 0);
  assert.equal(first.memory.disposed, 1);

  const secondClaim = await reclaim(run, "package-memory-held-replay");
  const second = await memoryDependencies(run);
  second.advance(1000);
  second.overrides.queue = async () => assert.fail("receipt replay must not submit");
  second.overrides.history = async () => assert.fail("receipt replay must not read history");
  second.overrides.observe = async () => assert.fail("receipt replay must not observe Comfy");
  const free = second.overrides.free;
  second.overrides.free = async (...args) => {
    const projected = readGenerationReceipt(run.job.id);
    assert.equal(projected.status, "available");
    assert.equal(projected.memoryObservations.length, 1, "sealed evidence must be appended before free");
    assert.equal(projected.memoryObservations[0].outcome, "succeeded");
    await free(...args);
  };
  assert.equal(await worker.runWorkflowPackageJob(secondClaim.claimed, secondClaim.context, second.overrides), "settled");
  const final = jobs.getJob(run.job.id);
  assert.equal(final.status, "succeeded");
  assert.equal(second.memory.probes, 0);
  assert.equal(second.memory.drains, 1);
  assert.equal(second.memory.disposed, 1);
  assert.equal(second.log.free, 1);
  assert.equal(second.log.release, 1);
  assert.deepEqual(final.result.executionMemoryCheckpoint.watch.provenance.rig, captured.watch.provenance.rig);
  assert.equal(final.result.executionMemoryCheckpoint.watch.finalized.coverage.restartGaps, 1);
  assert.ok(final.result.executionMemoryCheckpoint.recordedEventKey);
});

test("execution-memory append failure remains advisory while engine failure terminalizes and releases its lease once", async () => {
  const run = await createRun();
  const claim = await claimRun(run, "package-memory-advisory-append");
  const deps = await memoryDependencies(run, { failAppend: true, failed: true });
  assert.equal(await worker.runWorkflowPackageJob(claim.claimed, claim.context, deps.overrides), "settled");
  const final = jobs.getJob(run.job.id);
  assert.equal(final.status, "failed");
  assert.match(final.lastError, /real engine failure/);
  const capture = final.result.executionMemoryCheckpoint;
  assert.equal(capture.watch.finalized.outcome, "failed");
  assert.equal(capture.recordedEventKey, null);
  assert.match(capture.appendError, /not recorded.*advisory receipt outage/);
  assert.equal(readGenerationReceipt(run.job.id).memoryObservations.length, 0);
  assert.equal(deps.log.free, 1);
  assert.equal(deps.log.release, 1);
  assert.equal(deps.memory.disposed, 1);
});

test("terminal-intent replay restores memory before compile and does not backfill current runtime facts", async () => {
  const run = await createRun();
  const firstClaim = await claimRun(run, "package-memory-terminal-replay");
  const first = await memoryDependencies(run, { failed: true });
  first.overrides.resourceAdapters = resourceAdapters.defineWorkflowPackageResourceAdapters([{
    ...resourceAdapters.ITEM_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
    async fail() { throw new Error("temporary cleanup failure"); },
  }]);
  assert.equal(await worker.runWorkflowPackageJob(firstClaim.claimed, firstClaim.context, first.overrides), "held");
  const held = jobs.getJob(run.job.id);
  assert.equal(held.result.workflowPackageTerminalIntent.status, "failed");
  assert.equal(held.result.executionMemoryCheckpoint.watch.finalized, null);
  assert.equal(first.memory.drains, 0);

  const claim = await reclaim(run, "package-memory-terminal-replay");
  const replay = await memoryDependencies(run);
  replay.advance(1000);
  replay.overrides.compile = async () => assert.fail("terminal replay precedes compilation");
  replay.overrides.queue = async () => assert.fail("terminal replay must not submit");
  replay.overrides.history = async () => assert.fail("terminal replay must not read history");
  replay.overrides.observe = async () => assert.fail("terminal replay must not observe");
  assert.equal(await worker.runWorkflowPackageJob(claim.claimed, claim.context, replay.overrides), "settled");
  assert.equal(replay.memory.probes, 0);
  assert.equal(replay.memory.drains, 1);
  const final = jobs.getJob(run.job.id);
  assert.equal(final.result.executionMemoryCheckpoint.watch.finalized.outcome, "failed");
  assert.equal(readGenerationReceipt(run.job.id).memoryObservations.length, 1);
  assert.equal(replay.log.free, 1);
  assert.equal(replay.log.release, 1);
});
