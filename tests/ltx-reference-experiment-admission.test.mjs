import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  exactPromptAuthorshipEvidence,
  ltxAdmissionState,
  mkProject,
  mkShot,
  ref,
} from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-ltx-experiment-admission-"));
const projectDataDir = path.join(tmp, "project-data");
const inputDir = path.join(tmp, "comfy-input");
const outputDir = path.join(tmp, "comfy-output");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDataDir;
process.env.COMFY_INPUT_DIR = inputDir;
process.env.COMFY_OUTPUT_DIR = outputDir;

const jobs = await import("@/lib/projects/gpu-job-store");
const receipts = await import("@/lib/receipts/ltx-reference");
const { appendGenerationReceiptEvidence, initializeGenerationReceipt } =
  await import("@/lib/receipts/ledger");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const sqlite = await import("@/lib/server/sqlite");
const store = await import("@/lib/projects/store");
const {
  createLtxReferenceJobSnapshot,
} = await import("@/lib/projects/ltx-reference-snapshot");
const {
  createServerOwnedLtxReferenceChaosIntent,
  createServerOwnedLtxReferenceExperimentIntent,
} = await import("@/lib/projects/run-evidence");
const { enqueueRenderStageJob } = await import("@/lib/projects/render-job-server");

const sourceBytes = Buffer.from("candidate source keyframe bytes\n", "utf8");
const sourceIdentity = {
  sha256: createHash("sha256").update(sourceBytes).digest("hex"),
  byteLength: sourceBytes.length,
};

function inputRef(locator) {
  const parts = locator.split("/");
  return {
    filename: parts.pop(),
    subfolder: parts.join("/"),
    type: "input",
  };
}

function baselineForCurrent(current, label) {
  const projectId = `baseline-project-${label}`;
  const shotId = `baseline-shot-${label}`;
  const prompt = `${current.prompt} Baseline wording.`;
  const runId = randomUUID();
  const evidence = createServerOwnedLtxReferenceChaosIntent({
    current: {
      ...current,
      runId,
      recordedAt: "2026-07-13T10:00:00.000Z",
      projectId,
      shotId,
      prompt,
      outputPrefix: `video/${projectId}/${shotId}_ltx_reference`,
      promptAuthorship: exactPromptAuthorshipEvidence({ projectId, shotId, prompt }),
    },
  });
  return { projectId, shotId, prompt, runId, evidence };
}

function experiment(current, authority) {
  return createServerOwnedLtxReferenceExperimentIntent({
    current,
    baseline: authority,
    hypothesis: "Changing only the prompt changes the observed camera behavior.",
    controlledFactor: "prompt",
    expectedObservation: "The candidate follows the new camera direction.",
  });
}

function exactIntentPayload(evidence) {
  const run = evidence.currentInputs.run;
  return {
    contractVersion: 1,
    projectId: run.projectId,
    shotId: run.shotId,
    stage: "clip",
    lane: "ltx-template-reference",
    engine: "ltx",
    runEvidence: evidence,
    admissionContext: {
      method: "motion",
      motionEngine: "ltx",
      preservedShotState: ltxAdmissionState(),
      selectedLocator: { filename: "source.png", subfolder: "keyframes", type: "output" },
      cockpitTimelineMetadata: {
        width: 960,
        height: 544,
        fps: 24,
        requestedDurationSeconds: 5.04,
        submittedAsWorkflowSlots: false,
      },
    },
  };
}

function createRealBaseline(current, label) {
  const baseline = baselineForCurrent(current, label);
  const keyframe = ref(`source-${label}.png`, "keyframes");
  const shot = {
    ...mkShot({
      id: baseline.shotId,
      label: baseline.shotId,
      keyframe,
      status: "completed",
      stage: "keyframe_ready",
      durationSeconds: 5.04,
      method: "motion",
    }),
    prompt: baseline.prompt,
    seed: current.seed,
    width: 960,
    height: 544,
    fps: 24,
    motionEngine: "ltx",
  };
  const project = mkProject([shot], {
    id: baseline.projectId,
    slug: baseline.projectId,
    renderQuality: "draft",
  });
  const snapshot = createLtxReferenceJobSnapshot(
    project,
    shot,
    sourceIdentity,
    inputRef(current.referenceImage),
    baseline.evidence,
  );
  const job = jobs.createRenderStageJob({
    id: baseline.runId,
    projectId: baseline.projectId,
    shotId: baseline.shotId,
    stage: "clip",
    lane: "ltx-template-reference",
    sourceSeed: current.seed,
    referenceSnapshot: snapshot,
  });
  return { ...baseline, job };
}

async function candidateFixture(label) {
  const projectId = `candidate-project-${label}`;
  const shotId = `candidate-shot-${label}`;
  const keyframe = ref(`source-${label}.png`, "keyframes");
  const shot = {
    ...mkShot({
      id: shotId,
      keyframe,
      status: "completed",
      stage: "keyframe_ready",
      durationSeconds: 5.04,
      method: "motion",
    }),
    prompt: `A performer crosses the room in the ${label} candidate.`,
    seed: 700 + label.length,
    width: 960,
    height: 544,
    fps: 24,
    motionEngine: "ltx",
  };
  const project = mkProject([shot], {
    id: projectId,
    slug: projectId,
    renderQuality: "draft",
  });
  await fs.mkdir(path.join(outputDir, keyframe.subfolder), { recursive: true });
  await fs.writeFile(
    path.join(outputDir, keyframe.subfolder, keyframe.filename),
    sourceBytes,
  );
  await fs.mkdir(projectDataDir, { recursive: true });
  await fs.writeFile(
    path.join(projectDataDir, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
    "utf8",
  );
  return { project, shot };
}

async function assertNoCandidateAdmission(label, createEvidence) {
  const { project, shot } = await candidateFixture(label);
  let candidateRunId = null;
  const cleanups = [];
  await assert.rejects(
    enqueueRenderStageJob(
      {
        projectId: project.id,
        shotId: shot.id,
        stage: "clip",
        lane: "ltx-template-reference",
      },
      {
        startGpuWorker: () => {},
        createLtxReferenceRunEvidence: async (current) => {
          candidateRunId = current.runId;
          return createEvidence(current, cleanups);
        },
      },
    ),
    /baseline|receipt|evidence epoch|render-stage\/clip/i,
  );

  try {
    assert.ok(candidateRunId, "the candidate UUID must be reserved before baseline validation");
    assert.equal(jobs.getJob(candidateRunId), null, "baseline failure cannot create a Run");
    assert.equal(
      sqlite.cockpitDb()
        .prepare("SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?")
        .get(candidateRunId).count,
      0,
      "baseline failure cannot create receipt evidence",
    );
    const stored = await store.getProject(project.id);
    const storedShot = stored.shots.find((entry) => entry.id === shot.id);
    assert.equal(storedShot.status, "completed");
    assert.equal(storedShot.stage, "keyframe_ready");
    assert.equal(storedShot.promptId, null, "baseline failure cannot claim the Shot");
    await assert.rejects(
      fs.access(path.join(inputDir, `ltx_reference_${candidateRunId}.png`)),
      { code: "ENOENT" },
      "the rejected candidate's frozen copy must be removed",
    );
  } finally {
    for (const cleanup of cleanups.reverse()) cleanup();
    const unexpected = candidateRunId ? jobs.getJob(candidateRunId) : null;
    if (unexpected?.status === "admitting") {
      jobs.failLtxReferenceJobAdmission(
        { id: unexpected.id, projectId: unexpected.projectId, shotId: unexpected.shotId },
        "Unexpected test admission cleanup.",
      );
    } else if (unexpected) {
      jobs.updateJob(unexpected.id, {
        status: "stopped",
        finishedAt: new Date().toISOString(),
      });
    }
  }
}

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("missing, generic, and tampered Experiment baselines fail before atomic admission", async (t) => {
  await t.test("missing receipt baseline", async () => {
    await assertNoCandidateAdmission("missing", (current) => {
      const baseline = baselineForCurrent(current, "missing");
      return experiment(current, {
        name: "missing receipt baseline",
        receiptRunId: baseline.runId,
        receiptEventId: "a".repeat(64),
        evidence: baseline.evidence,
      });
    });
  });

  await t.test("generic non-LTX Run baseline", async () => {
    await assertNoCandidateAdmission("generic", (current, cleanups) => {
      const baseline = baselineForCurrent(current, "generic");
      const generic = jobs.createRenderStageJob({
        id: baseline.runId,
        projectId: baseline.projectId,
        shotId: baseline.shotId,
        stage: "clip",
      });
      initializeGenerationReceipt({
        runId: generic.id,
        evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
        evidence: {
          intent: { state: "present", payload: exactIntentPayload(baseline.evidence) },
        },
      });
      const event = readGenerationReceipt(generic.id).links.intent.latestEvent;
      cleanups.push(() => jobs.updateJob(generic.id, {
        status: "stopped",
        finishedAt: new Date().toISOString(),
      }));
      return experiment(current, {
        name: "generic non-LTX baseline",
        receiptRunId: generic.id,
        receiptEventId: event.eventId,
        evidence: baseline.evidence,
      });
    });
  });

  await t.test("tampered LTX intent baseline", async () => {
    await assertNoCandidateAdmission("tampered", (current, cleanups) => {
      const baseline = createRealBaseline(current, "tampered");
      const authority = receipts.readLtxReferenceReceiptBaseline({
        runId: baseline.job.id,
        name: "original LTX baseline",
      });
      const original = readGenerationReceipt(baseline.job.id).links.intent.latestEvent.payload;
      appendGenerationReceiptEvidence({
        runId: baseline.job.id,
        evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
        eventKey: "intent:tampered-after-selection",
        link: "intent",
        state: "present",
        payload: { ...original, engine: "wan" },
      });
      cleanups.push(() => jobs.failLtxReferenceJobAdmission(
        {
          id: baseline.job.id,
          projectId: baseline.job.projectId,
          shotId: baseline.job.shotId,
        },
        "Tampered baseline fixture complete.",
      ));
      return experiment(current, authority);
    });
  });
});

test("atomic Run admission revalidates an Experiment baseline after preflight", () => {
  const label = "atomic-race";
  const projectId = `candidate-project-${label}`;
  const shotId = `candidate-shot-${label}`;
  const runId = randomUUID();
  const prompt = "A performer crosses the room while the camera tracks left.";
  const frozenLocator = `ltx_reference_${runId}.png`;
  const current = {
    runId,
    recordedAt: "2026-07-13T11:00:00.000Z",
    projectId,
    shotId,
    prompt,
    referenceImage: frozenLocator,
    seed: 711,
    outputPrefix: `video/${projectId}/${shotId}_ltx_reference`,
    frozenReferenceSha256: sourceIdentity.sha256,
    frozenReferenceByteLength: sourceIdentity.byteLength,
    promptAuthorship: exactPromptAuthorshipEvidence({ projectId, shotId, prompt }),
  };
  const baseline = createRealBaseline(current, label);
  try {
    const authority = receipts.readLtxReferenceReceiptBaseline({
      runId: baseline.job.id,
      name: "atomic admission baseline",
    });
    const evidence = experiment(current, authority);
    const keyframe = ref(`candidate-${label}.png`, "keyframes");
    const shot = {
      ...mkShot({
        id: shotId,
        label: shotId,
        keyframe,
        status: "completed",
        stage: "keyframe_ready",
        durationSeconds: 5.04,
        method: "motion",
      }),
      prompt,
      seed: current.seed,
      width: 960,
      height: 544,
      fps: 24,
      motionEngine: "ltx",
    };
    const project = mkProject([shot], {
      id: projectId,
      slug: projectId,
      renderQuality: "draft",
    });
    const snapshot = createLtxReferenceJobSnapshot(
      project,
      shot,
      sourceIdentity,
      inputRef(frozenLocator),
      evidence,
    );

    const original = readGenerationReceipt(baseline.job.id).links.intent.latestEvent.payload;
    appendGenerationReceiptEvidence({
      runId: baseline.job.id,
      evidenceEpoch: receipts.GENERATION_EVIDENCE_EPOCH,
      eventKey: "intent:tampered-between-preflight-and-admission",
      link: "intent",
      state: "present",
      payload: { ...original, engine: "wan" },
    });

    assert.throws(
      () => jobs.createRenderStageJob({
        id: runId,
        projectId,
        shotId,
        stage: "clip",
        lane: "ltx-template-reference",
        sourceSeed: current.seed,
        referenceSnapshot: snapshot,
      }),
      /baseline|receipt|experiment/i,
    );
    assert.equal(jobs.getJob(runId), null, "the rejected candidate Run must roll back");
    assert.equal(
      sqlite.cockpitDb()
        .prepare("SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?")
        .get(runId).count,
      0,
      "the rejected candidate receipt must roll back with its Run",
    );
  } finally {
    jobs.failLtxReferenceJobAdmission(
      {
        id: baseline.job.id,
        projectId: baseline.job.projectId,
        shotId: baseline.job.shotId,
      },
      "Atomic baseline fixture complete.",
    );
  }
});
