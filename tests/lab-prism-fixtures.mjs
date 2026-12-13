/**
 * Real Prism takes for the tests: admitted through the real Lab saga, run
 * through the real worker with ComfyUI and the GPU stubbed at the worker's
 * own seams, adopted by the real Lab adapter into the real receipt ledger,
 * with a tap folder written by the REAL cockpit-taps pack
 * (comfy-nodes/tests/make_tap_session.py, ComfyUI's venv, CPU).
 *
 * The caller sets COCKPIT_HARDWARE_PROFILE=dgx-spark and COMFY_URL before it
 * imports this (the Lab packages are Spark-only, and the ComfyUI URL is read
 * once at import).
 */
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { comfyPackNotRun, comfyPackPython } from "./comfyui-pack-host.mjs";
import { writeClip } from "./lab-media-fixtures.mjs";

export { comfyPackNotRun };

const execFileP = promisify(execFile);
const COMFY_DIR = process.env.COMFY_DIR || path.join(os.homedir(), "ComfyUI");

const sharp = (await import("sharp")).default;
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const inputs = await import("@/lib/lab/lab-inputs-server");
const jobs = await import("@/lib/projects/gpu-job-store");
const worker = await import("@/lib/projects/workflow-package-job-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { resolveFfmpeg } = await import("@/lib/comfy/ffmpeg");

export const NO_KICK = Object.freeze({ ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" });
export const GEOMETRY = Object.freeze({ width: 1920, height: 1088, durationSeconds: 5, fps: 24 });
export const SEED = 424242;

export const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function revision(id) {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === id);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
}

export async function picture(rgb) {
  const bytes = await sharp({ create: { width: 64, height: 36, channels: 3, background: rgb } }).png().toBuffer();
  return inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
}

/**
 * The real pack writes a real session for this prompt id under the test's
 * ComfyUI output root. Null on a host that declares it has no ComfyUI
 * (CI_COMFYUI_AVAILABLE=0, tests/comfyui-pack-host.mjs): the caller logs
 * `comfyPackNotRun` and returns. Anywhere else a missing venv fails.
 */
export function writeTapSession(promptId, arms = "deaf") {
  const python = comfyPackPython();
  if (python === null) return null;
  const run = spawnSync(python, ["comfy-nodes/tests/make_tap_session.py", process.env.COMFY_OUTPUT_DIR, promptId, arms], {
    encoding: "utf8",
    env: { ...process.env, COMFY_DIR, PYTHONDONTWRITEBYTECODE: "1", CUDA_VISIBLE_DEVICES: "" },
    timeout: 240_000,
  });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`.slice(-4000));
  return JSON.parse(run.stdout.trim().split("\n").at(-1));
}

export async function drainQueue() {
  for (const job of jobs.listActiveWorkflowPackageJobs()) jobs.failWorkflowPackageJobAdmission({ id: job.id, resourceType: job.resourceType, resourceId: job.resourceId }, "test drain");
  for (;;) {
    const name = `drain-${randomUUID()}`;
    const generation = jobs.bootWorkerGeneration(name);
    const stale = jobs.claimNextGpuJob({ workerName: name, owner: name, generation, leaseMs: 30_000 });
    if (!stale) break;
    jobs.updateJobStrict(stale.id, { status: "failed", lastError: "test drain", finishedAt: new Date().toISOString() }, { workerName: name, owner: name, generation });
  }
}

/** A real WAV of `seconds` of tone, stored the way the route stores a song: streamed, and kept only once ffmpeg decodes it. */
export async function song(seconds, frequency = 440) {
  const file = path.join(process.env.COMFY_OUTPUT_DIR, `song-${frequency}-${seconds}.wav`);
  await execFileP(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${frequency}:sample_rate=48000:duration=${seconds}`, file], { timeout: 30_000 });
  const bytes = await fs.readFile(file);
  return inputs.storeLabAudioStream(new Blob([bytes]).stream(), "audio/wav");
}

/** Admit one Lab Run through the real saga; returns the saga's own admission record. An a2v lane takes the song after the picture. */
export async function admit(packageId, { slotValues = GEOMETRY, startSha256, songSha256 = null, mode = "i2v", prompt = "a kettle begins to whistle", seed = SEED } = {}) {
  const start = mode === "t2v" ? null : startSha256 ?? (await picture({ r: Math.floor(Math.random() * 255), g: 90, b: 40 })).sha256;
  const [admitted] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode,
    packageId,
    expectedRevision: revision(packageId),
    prompt,
    inputs: mode === "t2v" ? [] : songSha256 ? [start, songSha256] : [start],
    slotValues,
    seeds: [seed],
  }), NO_KICK);
  return admitted;
}

/** Drive the one worker through a Run whose ComfyUI history carries `outputs`. */
export async function settle(runId, outputs, memoryPolicyId = "studio") {
  const name = `prism-${randomUUID()}`;
  const generation = jobs.bootWorkerGeneration(name);
  const claimed = jobs.claimNextGpuJob({ workerName: name, owner: name, generation, leaseMs: 30_000 });
  assert.equal(claimed?.id, runId);
  return worker.runWorkflowPackageJob(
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
        verifiedAt: "2026-09-27T12:00:00.000Z",
        artifacts: manifest.artifacts.map(({ role, locator, byteLength, sha256 }) => ({ role, locator, byteLength, sha256 })),
      }),
      prepare: async () => ({ coldStart: true, memoryPolicy: { id: memoryPolicyId, argv: "--lowvram", source: "system-stats", detail: null, observedAt: "2026-09-27T12:00:00.000Z" } }),
      queue: async (_source, _compilation, options) => {
        await options.beforeSubmit?.();
        return { promptId: runId, number: 1 };
      },
      observe: async () => ({ state: "terminal", status: { phase: "completed", output: null, error: null, queuePosition: -1 } }),
      history: async () => ({
        [runId]: {
          prompt: [1, runId, jobs.getJob(runId).result.workflowPackageSubmission.candidateGraph],
          outputs,
          status: { completed: true, status_str: "success", messages: [] },
        },
      }),
      identifyArtifact: async (ref) => {
        const bytes = await fs.readFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename));
        return { sha256: sha(bytes), byteLength: bytes.length };
      },
      free: async () => undefined,
      recordAttempt: () => true,
      finalizeAttempt: () => undefined,
      recordExecutedWorkflow: () => undefined,
    },
  );
}

/**
 * The take's clip, where SaveVideo would put it. `color` picks the frames and `tone` its sound;
 * every clip is remuxed with its own Run id in the metadata, as SaveVideo
 * writes each Run's own graph into the container, so two takes of the same
 * frames never share a file SHA.
 */
export async function takeClip(runId, { color = "testsrc2", tone = 440 } = {}) {
  const base = await writeClip({ subfolder: `video/lab/${runId}`, filename: "base.mp4", width: 256, height: 144, frames: 25, audio: true, color, tone });
  const filename = `${runId}_00001_.mp4`;
  const target = path.join(path.dirname(base.path), filename);
  await execFileP(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-y", "-i", base.path, "-map", "0", "-c", "copy", "-metadata", `comment=${runId}`, target], { timeout: 60_000 });
  await fs.rm(base.path);
  return { filename, subfolder: `video/lab/${runId}`, type: "output" };
}

/** Isolated candidate registry record; this fixture's model verifier owns bytes, never a live import. */
export async function parityAdapter() {
  const { insertAdapter } = await import("@/lib/adapters/adapter-store");
  const sha256 = "7".repeat(64), at = "2026-09-30T00:00:00.000Z";
  return insertAdapter({ sha256, byteLength: 327287760, locator: `loras/cockpit/${sha256}.safetensors`,
    subject: "Parity fixture", engineFamily: "ltx25-22b", baseSha256: "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b",
    trigger: "kettle", licence: "ltx-2.x-community", state: "candidate", stateReason: "test fixture", stateChangedAt: at,
    provenance: { path: "fixture/lora.safetensors", trainingRunId: "fixture", checkpointStep: 30, datasetSha256: null, recipeSha256: null },
    header: { headerLength: 132040, tensors: 960, ranks: [32], dtypes: ["BF16"], targets: 480, audioTargets: 0, metadata: {} },
    keyMap: { source: "test", bases: [] }, importedAt: at });
}
