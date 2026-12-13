/**
 * A LONG CLIP'S EFFECT, IN WINDOWS, THROUGH THE ORCHESTRATOR (2026-09-14).
 * Held on isolated data with a real ledger, real receipts and real Run inputs;
 * the GPU worker, the cut and the join are simulated. Each window is its own
 * receipted Run on its own exact cut, one active at a time, sharing the
 * candidate as its ledger resource; a failed or stopped window ends the
 * candidate with no later window started; the finished windows are joined; a
 * windowed result is used only on every window's recorded clip and the joined
 * bytes; and a candidate nothing drives shows as stalled until Resume.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const REPO = path.resolve(import.meta.dirname, "..");
const SERVER = await import("@/lib/projects/shot-clip-effect-workflow-package-server");
const WINDOWS = await import("@/lib/projects/shot-clip-effect-windows-server");
const C = await import("@/lib/projects/shot-clip-effect-workflow-package-contract");
const store = await import("@/lib/projects/store");
const ingredients = await import("@/lib/projects/ingredients-store");
const { getJob } = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { refToPath } = await import("@/lib/comfy/ffmpeg");
const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { SHOT_CLIP_EFFECT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER: ADAPTER } = await import("@/lib/projects/workflow-package-resource-adapter");

const templatesDir = path.join(REPO, "templates");
const INSTRUCTION = "Reference shows a walkway. Edited shows the same scene with water added. ADD WATER shallow water around each step. Subject identity, clothing, framing, and background geometry are identical to the reference; only water-related elements differ between reference and edited.";
const request = { effectId: "water-simulation", instruction: INSTRUCTION, seed: 1212, shortSide: 544, loraStrength: 1 };

async function shotWithClip() {
  const project = await store.createProject({ name: `Windows ${randomUUID().slice(0, 6)}` });
  const shot = await store.addShot(project.id, { label: "Neon Beach", prompt: "Bandwidth walks on Neon Beach." });
  const bytes = Buffer.from(`isolated long clip ${project.id}`);
  const clip = { filename: `${shot.id}_take_00001_.mp4`, subfolder: "video/windows-test", type: "output" };
  await fs.mkdir(path.dirname(refToPath(clip)), { recursive: true });
  await fs.writeFile(refToPath(clip), bytes);
  await store.updateShot(project.id, shot.id, { clip, clipRunId: "run-take", status: "completed", stage: "done" });
  return { projectId: project.id, shotId: shot.id, clip, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length };
}

const activeFor = (candidateId) => cockpitDb().prepare("SELECT id, status FROM cockpit_jobs WHERE resource_id = ? AND status IN ('admitting','queued','claimed','running')").all(candidateId);
const runsFor = (candidateId) => cockpitDb().prepare("SELECT id FROM cockpit_jobs WHERE resource_id = ? ORDER BY created_at, rowid").all(candidateId).map((row) => getJob(row.id));
const runOf = (job) => ({ id: job.id, projectId: job.projectId, shotId: job.shotId, stage: job.stage, resourceType: job.resourceType, resourceId: job.resourceId });

/** The GPU worker, simulated: the one active window Run is claimed, then settled (or failed, or stopped) through the real adapter. */
function simulatedWorker({ failIndex = null, onActive = null, afterSettle = null, failWithoutSettling = false, maxSleeps = 40 } = {}) {
  const seen = { maxActive: 0, order: [], sleeps: 0 };
  return {
    seen,
    async sleep() {
      seen.sleeps += 1;
      if (seen.sleeps > maxSleeps) throw new Error("the orchestrator did not finish: it kept waiting");
      /* Only this test's own project: other tests leave their own Runs behind. */
      const candidateIds = new Set(cockpitDb().prepare("SELECT resource_id FROM cockpit_jobs WHERE resource_type = 'ltx-clip-candidate' AND project_id = ? AND status IN ('queued','claimed','running')").all(this.projectId).map((row) => row.resource_id));
      for (const candidateId of candidateIds) {
        const active = activeFor(candidateId);
        seen.maxActive = Math.max(seen.maxActive, active.length);
        for (const row of active) {
          const job = getJob(row.id);
          const payload = ADAPTER.parsePayload(job.payload);
          const run = runOf(job);
          ADAPTER.assertRunIdentity(payload, run);
          assert.equal((await ADAPTER.claim({ payload, run })).outcome, "already-owned");
          const index = payload.resource.sourceSnapshot.window.index;
          seen.order.push(index);
          await onActive?.(index, job);
          const current = getJob(job.id);
          if (current.stopRequested) {
            await ADAPTER.fail({ payload, run, reason: "Workflow Package render stopped." });
            cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'stopped', finished_at = ? WHERE id = ?").run(new Date().toISOString(), job.id);
          } else if (index === failIndex) {
            if (!failWithoutSettling) await ADAPTER.fail({ payload, run, reason: "ComfyUI reported a terminal execution error." });
            cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'failed', last_error = ?, finished_at = ? WHERE id = ?").run("ComfyUI reported a terminal execution error.", new Date().toISOString(), job.id);
          } else {
            const output = { filename: `window_out_${index}_00001_.mp4`, subfolder: "video/windows-test", type: "output" };
            assert.equal((await ADAPTER.adopt({ payload, run, output })).outcome, "adopted");
            cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', finished_at = ?, result_json = ? WHERE id = ?").run(
              new Date().toISOString(),
              JSON.stringify({ workflowPackageOutput: { contractVersion: 1, role: "generated-clip", mediaKind: "video", cardinality: "one", ref: output, sha256: "e".repeat(64), byteLength: 9 } }),
              job.id,
            );
            await afterSettle?.(index, candidateId);
          }
        }
      }
    },
  };
}

function harness(fixture, worker, extra = {}) {
  worker.projectId = fixture.projectId;
  const cuts = [];
  const joins = [];
  const loops = [];
  const windows = {
    cut: async (input) => {
      cuts.push(input);
      await fs.mkdir(path.dirname(refToPath(input.output)), { recursive: true });
      await fs.writeFile(refToPath(input.output), `cut ${input.startFrame}+${input.frames} of ${input.source.filename}`);
    },
    join: async (input) => {
      joins.push(input);
      await fs.mkdir(path.dirname(refToPath(input.output)), { recursive: true });
      await fs.writeFile(refToPath(input.output), `joined ${input.windows.length} windows`);
    },
    sleep: () => worker.sleep(),
    pollMs: 0,
    ...(extra.windows ?? {}),
  };
  const dependencies = {
    hardwareProfileId: () => "dgx-spark",
    newRunId: () => randomUUID(),
    probe: async () => ({ seconds: 331 / 24, width: 1920, height: 1088, fps: 24, audioSha256: "d".repeat(64) }),
    countFrames: async (ref, clipRunId) => ({ ref, clipRunId, sha256: fixture.sha256, byteLength: fixture.byteLength, frameCount: 331, fpsNumerator: 24, fpsDenominator: 1 }),
    compile: (compileRequest) => compileWorkflowPackage(compileRequest, { workflowsDir: templatesDir }),
    ensureWorker() {},
    windows,
    startWindows: (id, overrides) => { const loop = WINDOWS.ensureClipEffectWindowsWorker(id, overrides); loops.push(loop); return loop; },
    ...(extra.dependencies ?? {}),
  };
  return { dependencies, cuts, joins, loops };
}

async function candidateOf(fixture) {
  const list = await ingredients.listLtxClipCandidatesForShot({ projectId: fixture.projectId, shotId: fixture.shotId, candidateKind: "clip-effect" });
  return list[0];
}

test("a long clip is made in windows: each its own receipted Run on its own exact cut, one active at a time with the candidate as its resource, then joined", async () => {
  const fixture = await shotWithClip();
  const worker = simulatedWorker();
  const h = harness(fixture, worker);
  const admitted = await SERVER.admitShotClipEffect({ ...fixture, ...request }, h.dependencies);
  assert.equal(admitted.candidates[0].windows.count, 3);
  assert.equal(admitted.candidates[0].windows.current, 1);
  await Promise.all(h.loops);

  const candidate = await candidateOf(fixture);
  assert.equal(candidate.status, "completed", candidate.error ?? "");
  assert.equal(worker.seen.maxActive, 1, "never two window Runs active at once");
  assert.deepEqual(worker.seen.order, [0, 1, 2], "in order");
  const runs = runsFor(candidate.id);
  assert.equal(runs.length, 3);
  for (const [index, job] of runs.entries()) {
    assert.deepEqual([job.status, job.resourceType, job.resourceId, job.projectId, job.shotId, job.stage], ["succeeded", "ltx-clip-candidate", candidate.id, fixture.projectId, fixture.shotId, "clip"]);
    assert.notEqual(job.id, candidate.id, "a window Run has its own id");
    const source = job.payload.resource.sourceSnapshot;
    assert.equal(job.payload.recipe.version, C.SHOT_CLIP_EFFECT_WINDOW_RECIPE_VERSION);
    assert.deepEqual([source.window.index, source.window.count, source.window.startFrame, source.window.frames, source.window.overlapFrames], [index, 3, [0, 105, 210][index], 121, [0, 16, 16][index]]);
    assert.deepEqual([source.window.clip.sha256, source.window.clip.byteLength, source.window.clip.clipRunId], [fixture.sha256, fixture.byteLength, "run-take"], "every window names the whole clip's exact bytes");
    const cutBytes = await fs.readFile(refToPath({ filename: source.sourceClip.filename, subfolder: source.sourceClip.subfolder, type: "output" }));
    assert.equal(source.sourceClip.sha256, createHash("sha256").update(cutBytes).digest("hex"), "the Run reads its own cut, by hash");
    assert.equal(job.payload.bindings.find((b) => b.slotId === "sourceVideo").value.split("/")[1], job.id, "the input is this Run's own");
    assert.match(job.payload.bindings.find((b) => b.slotId === "outputPrefix").value, new RegExp(`_ltx_effect_water-simulation_w${index}$`));
    assert.equal(job.payload.bindings.find((b) => b.slotId === "prompt").value, INSTRUCTION, "every window binds the accepted instruction");
  }
  assert.deepEqual(h.cuts.map((cut) => [cut.startFrame, cut.frames, cut.source.filename]), [[0, 121, fixture.clip.filename], [105, 121, fixture.clip.filename], [210, 121, fixture.clip.filename]]);
  assert.equal(h.joins.length, 1);
  assert.deepEqual(h.joins[0].windows.map((w) => [w.startFrame, w.frames, w.video.filename]), [[0, 121, "window_out_0_00001_.mp4"], [105, 121, "window_out_1_00001_.mp4"], [210, 121, "window_out_2_00001_.mp4"]]);
  assert.deepEqual([h.joins[0].totalFrames, h.joins[0].audioSource.filename], [331, fixture.clip.filename], "the join covers the clip and takes its audio");
  assert.deepEqual(candidate.video, candidate.windows.join.output);
  const projection = await SERVER.projectShotClipEffects(fixture, { hardwareProfileId: () => "dgx-spark" });
  assert.deepEqual(projection.candidates[0].windows, { count: 3, completed: 3, current: null, stalled: false });
  assert.equal(projection.candidates[0].state, "completed");
  assert.equal((await store.getProject(fixture.projectId)).shots[0].clip.filename, fixture.clip.filename, "the Shot is untouched");
});

test("a window whose Run fails fails the candidate, and no later window starts", async () => {
  const fixture = await shotWithClip();
  const worker = simulatedWorker({ failIndex: 1 });
  const h = harness(fixture, worker);
  await SERVER.admitShotClipEffect({ ...fixture, ...request }, h.dependencies);
  await Promise.all(h.loops);
  const candidate = await candidateOf(fixture);
  assert.equal(candidate.status, "failed");
  assert.match(candidate.error, /^Window 2 of 3: ComfyUI reported a terminal execution error\./);
  assert.equal(runsFor(candidate.id).length, 2, "window 3 never started");
  assert.deepEqual(candidate.windows.entries.map((e) => e.status), ["completed", "failed", "pending"]);
  assert.equal(h.joins.length, 0);
});

test("stopping a windowed effect stops its active window and starts no further window", async () => {
  const fixture = await shotWithClip();
  let stopped = false;
  const worker = simulatedWorker({
    onActive: async (index) => {
      if (index === 0 && !stopped) {
        stopped = true;
        await SERVER.stopShotClipEffect({ ...fixture, candidateId: (await candidateOf(fixture)).id }, { hardwareProfileId: () => "dgx-spark", startWindows: async () => {} });
      }
    },
  });
  const h = harness(fixture, worker);
  await SERVER.admitShotClipEffect({ ...fixture, ...request }, h.dependencies);
  await Promise.all(h.loops);
  const candidate = await candidateOf(fixture);
  assert.equal(candidate.status, "failed");
  assert.equal(candidate.windows.stopRequested, true);
  assert.equal(runsFor(candidate.id).length, 1, "no window after the stop");
  assert.equal(runsFor(candidate.id)[0].status, "stopped");
  const projection = await SERVER.projectShotClipEffects(fixture, { hardwareProfileId: () => "dgx-spark" });
  assert.equal(projection.candidates[0].state, "stopped");
});

test("using a windowed result needs every window Run's recorded clip and the joined bytes, then swaps the joined clip in naming no single Run", async () => {
  const fixture = await shotWithClip();
  const worker = simulatedWorker();
  const h = harness(fixture, worker);
  await SERVER.admitShotClipEffect({ ...fixture, ...request }, h.dependencies);
  await Promise.all(h.loops);
  const candidate = await candidateOf(fixture);
  const use = () => SERVER.useShotClipEffectCandidate({ ...fixture, candidateId: candidate.id }, { hardwareProfileId: () => "dgx-spark" });

  const joinedPath = refToPath(candidate.windows.join.output);
  const original = await fs.readFile(joinedPath);
  await fs.writeFile(joinedPath, "replaced after the join");
  await assert.rejects(use(), /joined clip is unchanged/, "changed joined bytes are refused");
  await fs.writeFile(joinedPath, original);

  const middle = runsFor(candidate.id)[1];
  const result = JSON.parse(cockpitDb().prepare("SELECT result_json FROM cockpit_jobs WHERE id = ?").get(middle.id).result_json);
  cockpitDb().prepare("UPDATE cockpit_jobs SET result_json = ? WHERE id = ?").run(JSON.stringify({ workflowPackageOutput: { ...result.workflowPackageOutput, ref: { ...result.workflowPackageOutput.ref, filename: "other.mp4" } } }), middle.id);
  await assert.rejects(use(), /every window Run recorded its clip/, "a window whose Run recorded another clip is refused");
  cockpitDb().prepare("UPDATE cockpit_jobs SET result_json = ? WHERE id = ?").run(JSON.stringify(result), middle.id);

  const used = await use();
  assert.deepEqual(used.shot.clip, candidate.windows.join.output);
  assert.equal(used.shot.clipRunId, null, "a join of several Runs names none");
  assert.deepEqual(used.shot.takes.at(-1).clip, fixture.clip, "the replaced clip is a past take");
  assert.equal(used.candidates[0].inUse, true);
});

test("a windowed effect nothing drives shows as stalled, and Resume carries on with only the window its record calls for", async () => {
  const fixture = await shotWithClip();
  const worker = simulatedWorker();
  const idle = harness(fixture, worker, { dependencies: { startWindows: async () => {} } });
  await SERVER.admitShotClipEffect({ ...fixture, ...request }, idle.dependencies);
  const candidate = await candidateOf(fixture);
  assert.equal(runsFor(candidate.id).length, 1, "admission starts the first window itself");
  /* The first window settled in a process that has since restarted: its record and Run say so, and nothing in this process is driving the candidate. */
  const first = runsFor(candidate.id)[0];
  const output = { filename: "window_out_0_00001_.mp4", subfolder: "video/windows-test", type: "output" };
  assert.equal((await ingredients.settleLtxClipCandidateWindow({ id: candidate.id, index: 0, runId: first.id, video: output })).outcome, "applied");
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', finished_at = ?, result_json = ? WHERE id = ?").run(
    new Date().toISOString(),
    JSON.stringify({ workflowPackageOutput: { contractVersion: 1, role: "generated-clip", mediaKind: "video", cardinality: "one", ref: output, sha256: "e".repeat(64), byteLength: 9 } }),
    first.id,
  );
  let projection = await SERVER.projectShotClipEffects(fixture, { hardwareProfileId: () => "dgx-spark" });
  assert.deepEqual(projection.candidates[0].windows, { count: 3, completed: 1, current: 2, stalled: true });

  await assert.rejects(SERVER.resumeShotClipEffect({ ...fixture, candidateId: candidate.id }, { hardwareProfileId: () => "rtx5090" }), /runs only on the DGX Spark/);
  const live = harness(fixture, worker);
  projection = await SERVER.resumeShotClipEffect({ ...fixture, candidateId: candidate.id }, live.dependencies);
  await Promise.all(live.loops);
  const done = await candidateOf(fixture);
  assert.equal(done.status, "completed", done.error ?? "");
  assert.equal(runsFor(candidate.id).length, 3, "the two remaining windows, once each");
  assert.deepEqual(live.cuts.map((cut) => cut.startFrame), [105, 210]);
  await assert.rejects(SERVER.resumeShotClipEffect({ ...fixture, candidateId: candidate.id }, live.dependencies), /Only an unfinished effect made in windows/);
});

test("a window Run's identity is its own selector's Run and its candidate's resource, and its snapshot binds its place in the clip", async () => {
  const fixture = await shotWithClip();
  const worker = simulatedWorker();
  const idle = harness(fixture, worker, { dependencies: { startWindows: async () => {} } });
  await SERVER.admitShotClipEffect({ ...fixture, ...request }, idle.dependencies);
  const candidate = await candidateOf(fixture);
  const job = runsFor(candidate.id)[0];
  const payload = ADAPTER.parsePayload(job.payload);
  assert.throws(() => ADAPTER.assertRunIdentity(payload, { ...runOf(job), id: randomUUID() }), /does not match/);
  assert.equal((await ADAPTER.claim({ payload, run: { ...runOf(job), id: randomUUID() } })).outcome, "busy");
  const moved = structuredClone(job.payload);
  moved.resource.sourceSnapshot.window.startFrame = 1;
  assert.throws(() => C.assertShotClipEffectPayload(moved), /does not match its SHA-256|malformed/);
  const unversioned = structuredClone(job.payload);
  unversioned.recipe.version = C.SHOT_CLIP_EFFECT_RECIPE_VERSION;
  assert.throws(() => C.assertShotClipEffectPayload(unversioned), /Recipe, package, engine, or output identity/, "a window snapshot needs recipe version 2");
  const failed = await ADAPTER.fail({ payload: null, run: runOf(job), reason: "worker lost" });
  assert.deepEqual([failed.outcome, failed.exactRunOwnerReleased], ["failed", true], "a failure finds its window by the Run id, even without a payload");
  assert.equal((await candidateOf(fixture)).windows.entries[0].status, "failed");
});

test("the record gives a window its Run only in order, one at a time, and joins only when every window finished", async () => {
  const id = randomUUID();
  const clip = { filename: "whole.mp4", subfolder: "video/windows-test", type: "output" };
  await ingredients.createLtxClipCandidateWindowedRender({
    id, projectId: "p-order", shotId: "s-order", candidateKind: "clip-effect", sourceClip: clip, prompt: INSTRUCTION, effectId: "deblur", effectLabel: "Deblur", seed: 1,
    windows: { totalFrames: 385, fpsNumerator: 24, fpsDenominator: 1, windowFrames: 145, overlapFrames: 16, shortSide: 544, loraStrength: 1, clipSha256: "a".repeat(64), clipByteLength: 10, clipRunId: null, outputPrefix: "video/p/s_ltx_effect_deblur",
      entries: [0, 129, 240].map((startFrame, index) => ({ index, startFrame, frames: 145, runId: null, status: "pending", video: null, error: null })) },
  });
  const [a, b] = [randomUUID(), randomUUID()];
  assert.equal((await ingredients.assignLtxClipCandidateWindowRun({ id, index: 1, runId: b })).outcome, "stale", "not before window 1 finished");
  assert.equal((await ingredients.assignLtxClipCandidateWindowRun({ id, index: 0, runId: a })).outcome, "applied");
  assert.equal((await ingredients.assignLtxClipCandidateWindowRun({ id, index: 1, runId: b })).outcome, "stale", "not while window 1 renders");
  const join = { output: { filename: "joined.mp4", subfolder: "video/windows-test", type: "output" }, sha256: "b".repeat(64), byteLength: 5, recipe: "clip-effect-join@1" };
  assert.equal((await ingredients.commitLtxClipCandidateJoin({ id, join })).outcome, "stale", "no join before every window finished");
  assert.equal((await ingredients.settleLtxClipCandidateWindow({ id, index: 0, runId: b, video: join.output })).outcome, "stale", "another Run cannot settle the window");
  assert.equal((await ingredients.settleLtxClipCandidateWindow({ id, index: 0, runId: a, video: join.output })).outcome, "applied");
  assert.equal((await ingredients.assignLtxClipCandidateWindowRun({ id, index: 1, runId: b })).outcome, "applied");
  await ingredients.requestStopLtxClipCandidateWindows(id);
  await ingredients.settleLtxClipCandidateWindow({ id, index: 1, runId: b, video: join.output });
  assert.equal((await ingredients.assignLtxClipCandidateWindowRun({ id, index: 2, runId: randomUUID() })).outcome, "stale", "no window starts once a stop is asked");
});

test("a window Run that ends failed without its window settled still ends the candidate, and no later window starts", async () => {
  const fixture = await shotWithClip();
  const worker = simulatedWorker({ failIndex: 0, failWithoutSettling: true });
  const h = harness(fixture, worker);
  await SERVER.admitShotClipEffect({ ...fixture, ...request }, h.dependencies);
  await Promise.all(h.loops);
  const candidate = await candidateOf(fixture);
  assert.equal(candidate.status, "failed");
  assert.deepEqual(candidate.windows.entries.map((e) => e.status), ["failed", "pending", "pending"]);
  assert.match(candidate.error, /^Window 1 of 3: ComfyUI reported a terminal execution error\./, "the loop fails the window from the Run's own error");
  assert.equal(runsFor(candidate.id).length, 1);
});

test("a stop asked between windows starts no further window", async () => {
  const fixture = await shotWithClip();
  const worker = simulatedWorker({ afterSettle: async (index, candidateId) => { if (index === 0) await ingredients.requestStopLtxClipCandidateWindows(candidateId); } });
  const h = harness(fixture, worker);
  await SERVER.admitShotClipEffect({ ...fixture, ...request }, h.dependencies);
  await Promise.all(h.loops);
  const candidate = await candidateOf(fixture);
  assert.equal(candidate.status, "failed");
  assert.equal(candidate.error, "Stopped before window 2 of 3.");
  assert.equal(runsFor(candidate.id).length, 1, "window 2 never admitted");
});

/* ------------------------------------------------ one package per candidate -- */

const { readWorkflowPackageRuntimeCheckpoint } = await import("@/lib/receipts/workflow-package-runtime");
const WATER = "ltx25-ic-lora-water-simulation";
const WATER_CRF12 = "ltx25-ic-lora-water-simulation-crf12";

/** Set the Spark's encode switch for new Runs, as a restart with another `.env.local` would. */
function setEncodeSwitch(value) {
  if (value === undefined) delete process.env.COCKPIT_ENCODE_PROFILE; else process.env.COCKPIT_ENCODE_PROFILE = value;
}

async function withEncodeSwitch(value, body) {
  const saved = process.env.COCKPIT_ENCODE_PROFILE;
  setEncodeSwitch(value);
  try {
    return await body();
  } finally {
    setEncodeSwitch(saved);
  }
}

/** What each of a candidate's window Runs executed: its snapshot, its payload and its receipt must agree. */
function packagesExecuted(candidateId) {
  return runsFor(candidateId).map((job) => {
    const snapshot = job.payload.resource.sourceSnapshot.packageId;
    assert.equal(job.payload.package.artifactId, snapshot, "the payload executes the package its snapshot names");
    assert.equal(readWorkflowPackageRuntimeCheckpoint({ runId: job.id, evidenceEpoch: job.payload.evidenceEpoch }).packageId, snapshot, "and the receipt records it");
    return snapshot;
  });
}

test("a windowed effect decides its Workflow Package once: the encode switch flipped between windows cannot join CRF-12 and CRF-23 windows into one clip", async () => {
  for (const [admittedWith, flippedTo, expected] of [["spark-master", "codec-default", WATER_CRF12], [undefined, "spark-master", WATER]]) {
    await withEncodeSwitch(admittedWith, async () => {
      const fixture = await shotWithClip();
      /* A restart between windows with another switch: the next window is admitted under it. */
      const worker = simulatedWorker({ afterSettle: async (index) => { if (index === 0) setEncodeSwitch(flippedTo); } });
      const h = harness(fixture, worker);
      await SERVER.admitShotClipEffect({ ...fixture, ...request }, h.dependencies);
      await Promise.all(h.loops);
      const candidate = await candidateOf(fixture);
      assert.equal(candidate.status, "completed", candidate.error ?? "");
      assert.equal(process.env.COCKPIT_ENCODE_PROFILE, flippedTo, "the switch really moved before windows 2 and 3");
      assert.equal(candidate.windows.packageId, expected, "the candidate records the package it was admitted on");
      assert.deepEqual(packagesExecuted(candidate.id), [expected, expected, expected], `admitted ${admittedWith ?? "with no switch"}, flipped to ${flippedTo}`);
    });
  }
});

test("a windowed effect on the Spark executes the CRF-12 revision only when the switch asks, and its first graph otherwise", async () => {
  for (const [value, expected] of [["spark-master", WATER_CRF12], [undefined, WATER], ["codec-default", WATER]]) {
    await withEncodeSwitch(value, async () => {
      const fixture = await shotWithClip();
      const h = harness(fixture, simulatedWorker());
      await SERVER.admitShotClipEffect({ ...fixture, ...request }, h.dependencies);
      await Promise.all(h.loops);
      const candidate = await candidateOf(fixture);
      assert.equal(candidate.status, "completed", candidate.error ?? "");
      assert.deepEqual(packagesExecuted(candidate.id), [expected, expected, expected], `switch ${value ?? "unset"}`);
    });
  }
});

test("a candidate recorded before its package was frozen takes the package its first window's Run executed, and fails rather than guess when that Run cannot say", async () => {
  /* The record as the first CRF-12 code wrote it: no `windows.packageId`. */
  const legacy = { getCandidate: async (id) => { const render = await ingredients.getRenderById(id); if (render?.windows) delete render.windows.packageId; return render; } };
  async function stalledAfterFirstWindow() {
    const fixture = await shotWithClip();
    const idle = harness(fixture, simulatedWorker(), { dependencies: { startWindows: async () => {} } });
    await withEncodeSwitch("spark-master", () => SERVER.admitShotClipEffect({ ...fixture, ...request }, idle.dependencies));
    const candidate = await candidateOf(fixture);
    const first = runsFor(candidate.id)[0];
    const output = { filename: "window_out_0_00001_.mp4", subfolder: "video/windows-test", type: "output" };
    assert.equal((await ingredients.settleLtxClipCandidateWindow({ id: candidate.id, index: 0, runId: first.id, video: output })).outcome, "applied");
    cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', finished_at = ?, result_json = ? WHERE id = ?").run(
      new Date().toISOString(),
      JSON.stringify({ workflowPackageOutput: { contractVersion: 1, role: "generated-clip", mediaKind: "video", cardinality: "one", ref: output, sha256: "e".repeat(64), byteLength: 9 } }),
      first.id,
    );
    return { fixture, candidate, first };
  }

  await withEncodeSwitch(undefined, async () => {
    const { fixture, candidate } = await stalledAfterFirstWindow();
    const live = harness(fixture, simulatedWorker(), { windows: legacy });
    await SERVER.resumeShotClipEffect({ ...fixture, candidateId: candidate.id }, live.dependencies);
    await Promise.all(live.loops);
    const done = await candidateOf(fixture);
    assert.equal(done.status, "completed", done.error ?? "");
    assert.deepEqual(packagesExecuted(candidate.id), [WATER_CRF12, WATER_CRF12, WATER_CRF12], "resumed with the switch off, the later windows still match window 1");
  });

  await withEncodeSwitch(undefined, async () => {
    const { fixture, candidate, first } = await stalledAfterFirstWindow();
    const unreadable = { ...legacy, getJob: (id) => (id === first.id ? null : getJob(id)) };
    const live = harness(fixture, simulatedWorker(), { windows: unreadable });
    await SERVER.resumeShotClipEffect({ ...fixture, candidateId: candidate.id }, live.dependencies);
    await Promise.all(live.loops);
    const failed = await candidateOf(fixture);
    assert.equal(failed.status, "failed");
    assert.match(failed.error, /^Window 2 of 3 could not start: Window 1's Run no longer says which Workflow Package it executed/);
    assert.equal(runsFor(candidate.id).length, 1, "no window was admitted on a guess");
  });
});
