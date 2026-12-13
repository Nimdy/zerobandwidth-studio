import "server-only";

import path from "node:path";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { readLabRun } from "@/lib/lab/lab-store";
import { probeLabVideo, type LabVideoProbe } from "@/lib/lab/lab-media-server";
import { labRunMinFreeBytesOverride, labRunMinFreeBytesRule } from "@/lib/lab/lab-admission-floors";
import { engineMinFree, HOST_MEMORY_POLICY, type EngineFamily } from "@/lib/projects/model-residency";
import { readJobByIdReadOnly } from "@/lib/projects/workflow-package-job-read-store";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { benchModelFromReceipt } from "@/lib/lab/viz/bench-model";
import { benchEngineTelemetry, benchMemoryTelemetry } from "@/lib/lab/viz/bench-telemetry";
import type { LabBench, LabBenchFloors, LabBenchManifestArtifact } from "@/lib/lab/viz/bench-types";
import { receiptComfyWindow } from "@/lib/lab/viz/flight-spans";

/**
 * ONE LAB RUN'S BENCH (`GET /api/lab/runs/[id]/bench`): the bench model read
 * from its receipt, plus the readings other writers recorded about the same
 * Run, each with its writer named:
 *
 *   the output file     ffmpeg's read of it (size, frames, fps, codec)
 *   memory, engine      the Run's telemetry context (`context_json.gpu`,
 *                       `context_json.engine`), extremes only
 *   the floors          the guardian's own functions: `engineMinFree` with the
 *                       Lab's override (lib/lab/lab-admission-floors.ts), and
 *                       the host floor `HOST_MEMORY_POLICY` enforces. They are
 *                       this build's floors, not a record of the Run's day.
 *   the memory policy   what the guardian read when the model loaded (the
 *                       Run's result)
 *
 * The mode is lab_runs' own, never the telemetry row's `stage` (which the
 * package telemetry writer fills with "keyframe" for every Run). A read:
 * the database is opened read-only and nothing is written.
 */

const probes = new Map<string, Promise<LabVideoProbe>>();

function probeOnce(file: string, sha256: string): Promise<LabVideoProbe> {
  let pending = probes.get(sha256);
  if (!pending) {
    pending = probeLabVideo(file);
    probes.set(sha256, pending);
    pending.catch(() => probes.delete(sha256));
    if (probes.size > 64) probes.delete(probes.keys().next().value as string);
  }
  return pending;
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function telemetryContext(runId: string): unknown {
  try {
    const row = readExistingCockpitDb((db) => db.prepare("SELECT context_json FROM telemetry_render_attempts WHERE id = ? OR job_id = ? LIMIT 1").get(runId, runId)) as { context_json?: string } | null | undefined;
    return row?.context_json ? JSON.parse(row.context_json) : null;
  } catch {
    return null;
  }
}

function manifestOf(payload: Record<string, unknown> | null): LabBench["manifest"] {
  const manifest = object(payload?.modelManifest);
  const artifacts: LabBenchManifestArtifact[] = [];
  for (const raw of Array.isArray(manifest?.artifacts) ? manifest!.artifacts as unknown[] : []) {
    const entry = object(raw);
    if (!entry || typeof entry.byteLength !== "number" || typeof entry.locator !== "string") continue;
    const uses = Array.isArray(entry.uses) ? entry.uses as unknown[] : [];
    artifacts.push({
      role: typeof entry.role === "string" ? entry.role : "unknown",
      byteLength: entry.byteLength,
      file: path.posix.basename(entry.locator),
      sha256: typeof entry.sha256 === "string" ? entry.sha256 : "",
      nodeIds: uses.flatMap((use) => (typeof object(use)?.nodeId === "string" ? [object(use)!.nodeId as string] : [])),
    });
  }
  return {
    sha256: typeof manifest?.manifestSha256 === "string" ? manifest.manifestSha256 : null,
    artifacts,
    totalBytes: artifacts.length > 0 ? artifacts.reduce((sum, artifact) => sum + artifact.byteLength, 0) : null,
  };
}

function floorsFor(runId: string): LabBenchFloors | null {
  const read = readJobByIdReadOnly(runId);
  const payload = object(read.job?.payload);
  const engine = typeof payload?.engine === "string" ? payload.engine : null;
  if (!payload || (engine !== "ltx" && engine !== "z-image")) return null;
  const floorPayload = { contractVersion: payload.contractVersion, engine, modelManifest: payload.modelManifest };
  const override = labRunMinFreeBytesOverride(floorPayload);
  const policy = currentRuntimePolicy();
  return {
    profile: policy.id,
    engine,
    engineMinFreeBytes: engineMinFree(engine as EngineFamily, override),
    engineRule: labRunMinFreeBytesRule(floorPayload) ?? `the ${policy.id} profile's ${engine === "ltx" ? "LTX" : "Z-Image"} floor`,
    hostMinAvailableGb: HOST_MEMORY_POLICY.minAvailableGb,
    hostRule: "HOST_MIN_AVAILABLE_GB, set by COCKPIT_RENDER_MIN_AVAILABLE_GB when present: below it a load waits",
    note: "The guardian's floors as this build computes them for this Run's load; they are not a record of what the build of the Run's day enforced.",
  };
}

export async function readLabBench(runId: string): Promise<LabBench | null> {
  const run = readLabRun(runId);
  if (!run) return null;
  const receipt = readGenerationReceipt(runId);
  const model = benchModelFromReceipt(receipt);
  const packagePayload = object(receipt.links?.["workflow-package"]?.latestEvent?.payload);
  const context = telemetryContext(runId);
  let output: LabBench["output"] = null;
  if (run.output) {
    let probe: LabVideoProbe | null = null;
    let probeError: string | null = null;
    if (run.output.mediaKind === "video" && run.status === "succeeded") {
      const ref = { filename: run.output.ref.filename, subfolder: run.output.ref.subfolder ?? "", type: run.output.ref.type ?? "output" };
      try {
        probe = await probeOnce(refToPath(ref), run.output.sha256);
      } catch (error) {
        probeError = error instanceof Error ? error.message : String(error);
      }
    }
    output = {
      sha256: run.output.sha256,
      byteLength: run.output.byteLength,
      mediaKind: run.output.mediaKind,
      probe: probe ? { width: probe.width, height: probe.height, frames: probe.frames, fps: probe.fps, videoCodec: probe.videoCodec, pixelFormat: probe.pixelFormat, audioCodec: probe.audioCodec } : null,
      probeError,
    };
  }
  const policy = run.memoryPolicy;
  return {
    runId: run.runId,
    mode: run.mode,
    packageId: run.packageId,
    revisionId: typeof packagePayload?.revisionId === "string" ? packagePayload.revisionId : null,
    status: run.status,
    runSeed: run.seed,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    model,
    manifest: manifestOf(packagePayload),
    output,
    telemetry: {
      memory: benchMemoryTelemetry(context),
      engine: benchEngineTelemetry(context),
      source: "telemetry_render_attempts.context_json (gpu, engine)",
    },
    floors: floorsFor(runId),
    memoryPolicy: policy ? { id: typeof policy.id === "string" ? policy.id : null, argv: typeof policy.argv === "string" ? policy.argv : null } : null,
    receiptWindow: receiptComfyWindow(receipt.history ?? []),
  };
}
